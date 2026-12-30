import { AgentProfile, Attachment, LanguageId, LanguageInfo, ModelCheckStatus, PipelineKind, PipelineRun, PipelineStageName, PipelineStageResult, ProviderConfig } from '../types';
import { LANGUAGES, PLAN_AGENT_PROMPTS, PLAN_STAGE_LABELS, uid } from './defaults';
import { buildModelCandidates, classifyProbeError, findAvailableModel, providerHasKey, sendChat, summarizeProbeAttempts, withUsageCost } from './providers';

function detectLanguage(task: string): LanguageId {
  // Последнее явное упоминание языка в задаче побеждает:
  // «перепиши с Python на C++» -> cpp, «сделай на C++, не Python» -> python.
  // Порядок альтернатив важен: javascript раньше java, typescript раньше просто ts.
  const t = task.toLowerCase();
  const matches = Array.from(
    t.matchAll(/javascript|typescript|c#|csharp|с шарп|сишарп|dotnet|\.cs\b|c\+\+|cpp|с\+\+|\.cpp\b|python|питон|\.py\b|html5?|веб-?сайт|лендинг|вебстраниц|\bjs\b|\bts\b|bash|shell|скрипт на sh|\.sh\b|rust|\.rs\b|golang|на\s+go\b|java(?!(?:script))|\.java\b/g)
  );
  if (matches.length) {
    const last = matches[matches.length - 1][0];
    if (/javascript|\bjs\b/.test(last)) return 'javascript';
    if (/typescript|\bts\b/.test(last)) return 'typescript';
    if (/(c#|csharp|с шарп|сишарп|dotnet|\.cs)/.test(last)) return 'csharp';
    if (/(python|питон|\.py)/.test(last)) return 'python';
    if (/html|сайт|лендинг|вебстраниц/.test(last)) return 'html';
    if (/bash|shell|\.sh/.test(last)) return 'bash';
    if (/rust|\.rs/.test(last)) return 'rust';
    if (/golang|на\s+go/.test(last)) return 'go';
    if (/java/.test(last)) return 'java';
    return 'cpp';
  }
  // Без явного языка: «сделай сайт» -> HTML, а не молчаливый C++.
  if (/сайт|лендинг|веб-?страниц|landing|website/.test(t)) return 'html';
  return 'cpp';
}

function detectFileName(task: string, lang: LanguageInfo): string {
  const t = task.toLowerCase();
  let base = 'main';
  if (/калькулятор|calculator/.test(t)) base = 'calculator';
  else if (/сортиров|sort/.test(t)) base = 'sort';
  else if (/игр|game/.test(t)) base = 'game';
  else if (/замет|note|todo/.test(t)) base = 'notes';
  else if (/чат|chat/.test(t)) base = 'chat';
  else if (/конвертер|convert/.test(t)) base = 'converter';
  else if (/матриц|matrix/.test(t)) base = 'matrix';
  else if (/сайт|лендинг|landing|website/.test(t)) base = 'index';
  return base + lang.ext;
}

export function detectLanguageAndFile(task: string): { language: LanguageId; fileName: string; info: LanguageInfo } {
  const language = detectLanguage(task);
  const info = LANGUAGES[language];
  const fileName = detectFileName(task, info);
  return { language, fileName, info };
}

export function extractCode(text: string): string {
  if (!text) return '';
  // Берём САМЫЙ ДЛИННЫЙ fenced-блок: короткий первый блок часто бывает
  // примером использования/фрагментом из пояснения, а не полным кодом.
  // Тег языка допускает любые символы до конца строки (objective-c, c++17, CRLF).
  const all = Array.from(text.matchAll(/```[^\r\n]*\r?\n([\s\S]*?)```/g)).map((m) => m[1].trim()).filter(Boolean);
  if (all.length) return all.sort((a, b) => b.length - a.length)[0];
  return text.trim();
}

export interface ParsedOutputFile {
  path: string;
  content: string;
}

function sanitizeOutputPath(raw: string): string | null {
  const p = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((seg) => seg === '..' || seg === '')) return null;
  return p;
}

/**
 * Многофайловый протокол агента:
 * === FILE: path/to/file ===
 * ```lang ... ```
 * Возвращает null, если файлов меньше двух (обычный одиночный вывод).
 */
export function parseMultiFileOutput(text: string): ParsedOutputFile[] | null {
  if (!text || !text.includes('=== FILE:')) return null;
  const out: ParsedOutputFile[] = [];
  const re = /=== FILE:\s*(.+?)\s*===\s*\n([\s\S]*?)(?=(?:\n=== FILE:)|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const cleanPath = sanitizeOutputPath(m[1]);
    if (!cleanPath) continue;
    const body = m[2].trim();
    const code = extractCode(body);
    out.push({ path: cleanPath, content: code + '\n' });
  }
  return out.length > 1 ? out : null;
}

function previewFromStream(raw: string, kind: PipelineKind): string {
  if (kind === 'plan') return raw;
  if (parseMultiFileOutput(raw)) return raw;
  const code = extractCode(raw);
  return code.replace(/^```[^\n\r]*\r?\n?/, '').replace(/```\s*$/, '').trimEnd();
}

export function simpleFormat(code: string): string {
  // gentle whitespace normalization only
  return code
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

function demoCode(task: string, lang: LanguageId, stage: PipelineStageName): string {
  const note = ({
    coder: 'Черновик от Кодировщика',
    reviewer: 'Улучшено Проверяющим',
    fixer: 'Финальная версия после Исправлятора',
    custom: 'Результат пользовательского этапа',
  } as Record<string, string>)[stage] || 'Результат этапа';

  if (lang === 'python') {
    return `# ${note}
# Задача: ${task}

def add(a, b):
    return a + b

def sub(a, b):
    return a - b

def mul(a, b):
    return a * b

def div(a, b):
    if b == 0:
        raise ValueError("Деление на ноль невозможно")
    return a / b


def read_number(prompt):
    while True:
        try:
            return float(input(prompt))
        except ValueError:
            print("Ошибка: введите число.")


def main():
    print("=== Калькулятор ===")
    while True:
        print("\\nВыберите операцию:")
        print("1. Сложение (+)")
        print("2. Вычитание (-)")
        print("3. Умножение (*)")
        print("4. Деление (/)")
        print("0. Выход")
        choice = input("Ваш выбор: ").strip()

        if choice == "0":
            print("До свидания!")
            break
        if choice not in {"1", "2", "3", "4"}:
            print("Неверный выбор, попробуйте снова.")
            continue

        a = read_number("Первое число: ")
        b = read_number("Второе число: ")

        try:
            if choice == "1":
                result = add(a, b)
                op = "+"
            elif choice == "2":
                result = sub(a, b)
                op = "-"
            elif choice == "3":
                result = mul(a, b)
                op = "*"
            else:
                result = div(a, b)
                op = "/"
            print(f"Результат: {a} {op} {b} = {result}")
        except ValueError as e:
            print(f"Ошибка: {e}")


if __name__ == "__main__":
    main()
`;
  }

  if (lang === 'csharp') {
    return `// ${note}
// Задача: ${task}
using System;
using System.Globalization;

class Calculator
{
    static double ReadNumber(string prompt)
    {
        while (true)
        {
            Console.Write(prompt);
            var input = Console.ReadLine();
            if (double.TryParse(input, NumberStyles.Float, CultureInfo.InvariantCulture, out double value) ||
                double.TryParse(input, NumberStyles.Float, CultureInfo.CurrentCulture, out value))
            {
                return value;
            }
            Console.WriteLine("Ошибка: введите корректное число.");
        }
    }

    static void Main()
    {
        Console.WriteLine("=== Калькулятор ===");
        while (true)
        {
            Console.WriteLine();
            Console.WriteLine("1. Сложение (+)");
            Console.WriteLine("2. Вычитание (-)");
            Console.WriteLine("3. Умножение (*)");
            Console.WriteLine("4. Деление (/)");
            Console.WriteLine("0. Выход");
            Console.Write("Ваш выбор: ");
            var choice = (Console.ReadLine() ?? "").Trim();

            if (choice == "0")
            {
                Console.WriteLine("До свидания!");
                break;
            }
            if (choice != "1" && choice != "2" && choice != "3" && choice != "4")
            {
                Console.WriteLine("Неверный выбор, попробуйте снова.");
                continue;
            }

            double a = ReadNumber("Первое число: ");
            double b = ReadNumber("Второе число: ");

            if (choice == "4" && b == 0)
            {
                Console.WriteLine("Ошибка: деление на ноль невозможно.");
                continue;
            }

            double result = choice switch
            {
                "1" => a + b,
                "2" => a - b,
                "3" => a * b,
                "4" => a / b,
                _ => 0
            };

            string op = choice switch { "1" => "+", "2" => "-", "3" => "*", "4" => "/", _ => "?" };
            Console.WriteLine($"Результат: {a} {op} {b} = {result}");
        }
    }
}
`;
  }

  if (lang === 'html') {
    return `<!-- ${note} -->
<!-- Задача: ${task} -->
<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Calculator</title>
  <style>body { font-family: system-ui, sans-serif; max-width: 420px; margin: 40px auto; } input, select, button { font-size: 16px; padding: 8px; margin: 4px; }</style>
</head>
<body>
  <h1>Калькулятор</h1>
  <input id="a" type="number" value="0" />
  <select id="op"><option>+</option><option>-</option><option>*</option><option>/</option></select>
  <input id="b" type="number" value="0" />
  <button id="calc">=</button>
  <p id="out"></p>
  <script>
    document.getElementById('calc').addEventListener('click', function () {
      var a = parseFloat(document.getElementById('a').value);
      var b = parseFloat(document.getElementById('b').value);
      var op = document.getElementById('op').value;
      var r = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : b === 0 ? NaN : a / b;
      document.getElementById('out').textContent = isNaN(r) ? 'Ошибка: деление на ноль' : ('Результат: ' + r);
    });
  </script>
</body>
</html>
`;
  }

  if (lang === 'javascript' || lang === 'typescript') {
    return `// ${note}
// Задача: ${task}
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const a = Number(lines[0]);
const op = (lines[1] || '+').trim();
const b = Number(lines[2]);
function calc(x, o, y) {
  if (o === '+') return x + y;
  if (o === '-') return x - y;
  if (o === '*') return x * y;
  if (o === '/') {
    if (y === 0) throw new Error('Деление на ноль невозможно');
    return x / y;
  }
  throw new Error('Неизвестная операция: ' + o);
}
try {
  console.log('Результат: ' + calc(a, op, b));
} catch (e) {
  console.error('Ошибка: ' + e.message);
}
`;
  }

  if (lang === 'bash') {
    return `#!/usr/bin/env bash
# ${note}
# Задача: ${task}
read -r -p "Первое число: " A
read -r -p "Операция (+ - * /): " OP
read -r -p "Второе число: " B
case "$OP" in
  +) echo "Результат: $(awk -v a="$A" -v b="$B" 'BEGIN{print a+b}')" ;;
  -) echo "Результат: $(awk -v a="$A" -v b="$B" 'BEGIN{print a-b}')" ;;
  '*') echo "Результат: $(awk -v a="$A" -v b="$B" 'BEGIN{print a*b}')" ;;
  /)
    if [ "$B" = "0" ]; then echo "Ошибка: деление на ноль невозможно"; else echo "Результат: $(awk -v a="$A" -v b="$B" 'BEGIN{print a/b}')"; fi
    ;;
  *) echo "Неизвестная операция: $OP" ;;
esac
`;
  }

  if (lang === 'rust') {
    return `// ${note}
// Задача: ${task}
use std::io::{self, BufRead};

fn main() {
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines().map(|l| l.unwrap_or_default());
    let a: f64 = lines.next().unwrap_or_default().trim().parse().unwrap_or(0.0);
    let op = lines.next().unwrap_or_default();
    let b: f64 = lines.next().unwrap_or_default().trim().parse().unwrap_or(0.0);
    let result = match op.trim() {
        "+" => a + b,
        "-" => a - b,
        "*" => a * b,
        "/" => {
            if b == 0.0 {
                println!("Ошибка: деление на ноль невозможно");
                return;
            }
            a / b
        }
        _ => {
            println!("Неизвестная операция");
            return;
        }
    };
    println!("Результат: {}", result);
}
`;
  }

  if (lang === 'go') {
    return `// ${note}
// Задача: ${task}
package main

import "fmt"

func main() {
    var a, b float64
    var op string
    fmt.Print("Первое число: ")
    fmt.Scan(&a)
    fmt.Print("Операция (+ - * /): ")
    fmt.Scan(&op)
    fmt.Print("Второе число: ")
    fmt.Scan(&b)
    switch op {
    case "+":
        fmt.Println("Результат:", a+b)
    case "-":
        fmt.Println("Результат:", a-b)
    case "*":
        fmt.Println("Результат:", a*b)
    case "/":
        if b == 0 {
            fmt.Println("Ошибка: деление на ноль невозможно")
        } else {
            fmt.Println("Результат:", a/b)
        }
    default:
        fmt.Println("Неизвестная операция:", op)
    }
}
`;
  }

  if (lang === 'java') {
    return `// ${note}
// Задача: ${task}
import java.util.Scanner;

class main {
    public static void main(String[] args) {
        Scanner in = new Scanner(System.in);
        System.out.print("Первое число: ");
        double a = in.nextDouble();
        System.out.print("Операция (+ - * /): ");
        String op = in.next();
        System.out.print("Второе число: ");
        double b = in.nextDouble();
        switch (op) {
            case "+" -> System.out.println("Результат: " + (a + b));
            case "-" -> System.out.println("Результат: " + (a - b));
            case "*" -> System.out.println("Результат: " + (a * b));
            case "/" -> {
                if (b == 0) {
                    System.out.println("Ошибка: деление на ноль невозможно");
                } else {
                    System.out.println("Результат: " + (a / b));
                }
            }
            default -> System.out.println("Неизвестная операция: " + op);
        }
        in.close();
    }
}
`;
  }

  // cpp
  return `// ${note}
// Задача: ${task}
#include <iostream>
#include <limits>
#include <iomanip>

using namespace std;

double readNumber(const string& prompt) {
    while (true) {
        cout << prompt;
        double value;
        if (cin >> value) {
            return value;
        }
        cout << "Ошибка: введите корректное число.\\n";
        cin.clear();
        cin.ignore(numeric_limits<streamsize>::max(), '\\n');
    }
}

int main() {
    cout << "=== Калькулятор ===" << endl;
    while (true) {
        cout << "\\n1. Сложение (+)\\n";
        cout << "2. Вычитание (-)\\n";
        cout << "3. Умножение (*)\\n";
        cout << "4. Деление (/)\\n";
        cout << "0. Выход\\n";
        cout << "Ваш выбор: ";

        int choice;
        if (!(cin >> choice)) {
            cout << "Ошибка: введите число от 0 до 4.\\n";
            cin.clear();
            cin.ignore(numeric_limits<streamsize>::max(), '\\n');
            continue;
        }

        if (choice == 0) {
            cout << "До свидания!" << endl;
            break;
        }
        if (choice < 1 || choice > 4) {
            cout << "Неверный выбор, попробуйте снова.\\n";
            continue;
        }

        double a = readNumber("Первое число: ");
        double b = readNumber("Второе число: ");

        if (choice == 4 && b == 0.0) {
            cout << "Ошибка: деление на ноль невозможно.\\n";
            continue;
        }

        double result = 0.0;
        char op = '?';
        switch (choice) {
            case 1: result = a + b; op = '+'; break;
            case 2: result = a - b; op = '-'; break;
            case 3: result = a * b; op = '*'; break;
            case 4: result = a / b; op = '/'; break;
        }

        cout << fixed << setprecision(6);
        cout << "Результат: " << a << " " << op << " " << b << " = " << result << endl;
    }
    return 0;
}
`;
}

export function stageLabelFor(role: PipelineStageName, kind: PipelineKind, fallback: string): string {
  const planLabel = (PLAN_STAGE_LABELS as Record<string, string>)[role];
  return kind === 'plan' ? planLabel || fallback : fallback;
}

function planStageInput(role: PipelineStageName, task: string, lang: LanguageInfo, targetFile: string, previous?: string): string {
  if (role === 'coder') {
    return `Задача: ${task}\nЦелевой язык реализации: ${lang.name}\nЦелевой файл (когда дойдём до Build): ${targetFile}\nПроанализируй задачу. Код не реализуй.`;
  }
  if (role === 'reviewer') {
    return `Задача: ${task}\nЦелевой язык: ${lang.name}\nЦелевой файл: ${targetFile}\nВот анализ Аналитика. Составь подробный пошаговый план реализации.\n\nАНАЛИЗ:\n${previous || ''}`;
  }
  if (role === 'fixer') {
    return `Задача: ${task}\nЦелевой язык: ${lang.name}\nЦелевой файл: ${targetFile}\nВот план после Архитектора. Проверь его, исправь пропуски и верни финальный план.\n\nПЛАН:\n${previous || ''}`;
  }
  return `Задача: ${task}\nЦелевой язык: ${lang.name}\nЦелевой файл: ${targetFile}\nВот результат предыдущего этапа. Выполни свою часть плана и верни обновлённый план целиком.\n\nПРЕДЫДУЩИЙ ЭТАП:\n${previous || ''}`;
}

export function isAbortError(err: any, signal?: AbortSignal): boolean {
  const msg = String(err?.message || '');
  // Настоящая отмена: AbortError нашего stoppedError или aborted сигнал именно этого запуска.
  // Чужие ошибки, пришедшие в момент отмены по другой причине, сюда не попадают.
  return !!signal?.aborted && (err?.name === 'AbortError' || /запрос остановлен|aborted/i.test(msg));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err: any = new Error('Запрос остановлен.');
    err.name = 'AbortError';
    throw err;
  }
}

const MULTI_FILE_PROTOCOL = `Если решение состоит из нескольких файлов (например .cpp + .h, HTML+CSS+JS, несколько модулей), выводи КАЖДЫЙ файл в формате:
=== FILE: путь/к/файлу ===
\`\`\`язык
...код файла...
\`\`\`
Если файл один — просто один блок \`\`\` с кодом, без заголовка FILE:.`;

function buildStageInput(role: PipelineStageName, task: string, lang: LanguageInfo, fileName: string, previousCode?: string, context?: string, appInstructionText?: string): string {
  const appBlock = appInstructionText ? `\n\n${appInstructionText}` : '';
  if (role === 'coder') {
    return `Задача: ${task}\nЯзык: ${lang.name}\nГлавный файл: ${fileName}\nНапиши полный рабочий код.\n${MULTI_FILE_PROTOCOL}${appBlock}${context ? `\n\n${context}` : ''}`;
  }
  if (role === 'reviewer') {
    return `Задача: ${task}\nЯзык: ${lang.name}\nИмя файла: ${fileName}\nВот код от кодировщика. Улучши его (читаемость, структура, лишнее убрать), но сохрани поведение. Сохрани многофайловый формат === FILE: ... === и папку приложения, если они есть.\n\nКОД:\n\`\`\`\n${previousCode || ''}\n\`\`\`${appBlock}`;
  }
  if (role === 'fixer') {
    return `Задача: ${task}\nЯзык: ${lang.name}\nГлавный файл: ${fileName}\nВот код после ревью. Найди и исправь ошибки и граничные случаи. Верни финальную версию.\n${MULTI_FILE_PROTOCOL}${appBlock}\n\nКОД:\n\`\`\`\n${previousCode || ''}\n\`\`\``;
  }
  return `Задача: ${task}\nЯзык: ${lang.name}\nГлавный файл: ${fileName}\nВот результат предыдущего этапа. Выполни свою задачу по своей системной инструкции и верни полный результат целиком (код — в формате ниже, текст — обычным текстом).\n${MULTI_FILE_PROTOCOL}${appBlock}${context ? `\n\n${context}` : ''}\n\nПРЕДЫДУЩИЙ РЕЗУЛЬТАТ:\n\`\`\`\n${previousCode || ''}\n\`\`\``;
}

export type PipelineEvent =
  | { type: 'stage-start'; stage: PipelineStageResult }
  | { type: 'stage-progress'; stage: PipelineStageResult }
  | { type: 'stage-done'; stage: PipelineStageResult }
  | { type: 'stage-error'; stage: PipelineStageResult }
  | { type: 'done'; run: PipelineRun };

export interface AgentModelResolvedInfo {
  provider: ProviderConfig['id'];
  model: string;
  status: ModelCheckStatus;
  message: string;
  checkedAt: number;
}

export async function runPipeline(opts: {
  task: string;
  agents: AgentProfile[];
  providers: ProviderConfig[];
  onEvent: (e: PipelineEvent) => void;
  shouldFormat: boolean;
  autoCheckAgents?: boolean;
  kind?: PipelineKind;
  context?: string;
  appInstruction?: string;
  attachments?: Attachment[];
  signal?: AbortSignal;
  onAgentModelResolved?: (agentKey: string, info: AgentModelResolvedInfo) => void;
}): Promise<PipelineRun> {
  const { task, agents, providers, onEvent, shouldFormat, autoCheckAgents, onAgentModelResolved, signal } = opts;
  const kind: PipelineKind = opts.kind || 'build';
  const detected = detectLanguageAndFile(task);
  const language = detected.language;
  const info = detected.info;
  const targetFileName = detected.fileName;
  const fileName = kind === 'plan' ? 'plan.md' : targetFileName;
  const run: PipelineRun = {
    id: uid('run'),
    task,
    language,
    fileName,
    stages: [],
    finalCode: '',
    status: 'running',
    createdAt: Date.now(),
    kind,
  };

  let previousCode = '';
  let cancelled = false;
  for (const agent of agents) {
    const provider = providers.find((p) => p.id === agent.provider) || providers[0];
    const stage: PipelineStageResult = {
      agentKey: agent.id || agent.role,
      role: agent.role,
      label: stageLabelFor(agent.role, kind, agent.label),
      status: agent.enabled ? 'running' : 'skipped',
      model: agent.model,
      provider: agent.provider,
      output: '',
      startedAt: Date.now(),
    };
    run.stages.push(stage);

    if (!agent.enabled) {
      stage.notes = 'Этап выключен в настройках агентов.';
      stage.finishedAt = Date.now();
      onEvent({ type: 'stage-done', stage: { ...stage } });
      continue;
    }

    if (cancelled || signal?.aborted) {
      cancelled = true;
      stage.status = 'cancelled';
      stage.notes = 'Не запущен: конвейер отменён пользователем.';
      stage.finishedAt = Date.now();
      onEvent({ type: 'stage-done', stage: { ...stage } });
      continue;
    }

    onEvent({ type: 'stage-start', stage: { ...stage } });

    try {
      throwIfAborted(signal);
      let output = '';
      const hasKey = providerHasKey(provider);
      if (!hasKey) {
        // demo fallback
        await delay(900 + Math.random() * 600, signal);
        output = kind === 'plan'
          ? `# План (демо)\n\nЗадача: ${task}\nЦелевой язык: ${info.name}\nЦелевой файл при Build: ${targetFileName}\n\n## Этап: ${stage.label}\n\n- [ ] Уточнить вход и выход программы\n- [ ] Спроектировать функции в файле ${targetFileName}\n- [ ] Реализовать основной сценарий\n- [ ] Добавить обработку ошибок ввода и граничных случаев\n- [ ] Проверить сборку и запуск на примерах\n\n> Демо-план: задан API-ключ — здесь будет настоящий план от нейросети.`
          : demoCode(task, language, agent.role);
        stage.notes = `Демо-режим: для ${provider.name} не задан API-ключ. Показан примерный результат.`;
        onAgentModelResolved?.(agent.id || agent.role, {
          provider: provider.id,
          model: agent.model,
          status: 'no_key',
          message: `Не задан API-ключ для ${provider.name}`,
          checkedAt: Date.now(),
        });
      } else {
        // Автопроверка/автоподбор доступной модели перед этапом.
        let effectiveModel = agent.model;
        if (autoCheckAgents) {
          throwIfAborted(signal);
          const knownGood = agents
            .filter((a) => a.provider === provider.id && a.modelStatus === 'ok' && a.model)
            .map((a) => a.model);
          // модели, уже успешно отработавшие в этом запуске
          run.stages
            .filter((s) => s.provider === provider.id && s.status === 'done' && s.model)
            .forEach((s) => knownGood.push(s.model));
          const candidates = buildModelCandidates(provider, agent.model, knownGood);
          const found = await findAvailableModel(provider, candidates, { maxAttempts: 5, signal });
          if (!found.model) {
            if (signal?.aborted) throwIfAborted(signal);
            const last = found.attempts[found.attempts.length - 1];
            const status: ModelCheckStatus =
              last?.kind === 'not_found' ? 'not_found' : last?.kind === 'temp_unavailable' ? 'temp_unavailable' : last?.kind === 'auth' ? 'auth' : last?.kind === 'no_key' ? 'no_key' : last?.kind === 'aborted' ? 'cancelled' : 'error';
            const msg = `Автоподбор: ни одна модель не заработала — ${summarizeProbeAttempts(found.attempts)}`;
            onAgentModelResolved?.(agent.id || agent.role, { provider: provider.id, model: agent.model, status, message: msg, checkedAt: Date.now() });
            throw new Error(msg);
          }
          effectiveModel = found.model;
          stage.model = effectiveModel;
          onAgentModelResolved?.(agent.id || agent.role, {
            provider: provider.id,
            model: effectiveModel,
            status: 'ok',
            message: effectiveModel === agent.model ? 'Модель доступна' : `Автоподбор: выбрана доступная модель ${effectiveModel} (${summarizeProbeAttempts(found.attempts)})`,
            checkedAt: Date.now(),
          });
          if (effectiveModel !== agent.model) {
            stage.notes = `Автоподбор модели: ${agent.model} недоступна, выбрана ${effectiveModel}.`;
          }
          // обновим карточку этапа в UI сразу после подбора
          onEvent({ type: 'stage-start', stage: { ...stage } });
        }
        const userInput = kind === 'plan'
          ? planStageInput(agent.role, task, info, targetFileName, previousCode)
          : buildStageInput(agent.role, task, info, fileName, previousCode, opts.context, opts.appInstruction);
        const effectiveSystemPrompt = kind === 'plan' ? ((PLAN_AGENT_PROMPTS as Record<string, string>)[agent.role] || agent.systemPrompt) : agent.systemPrompt;
        // Реальный запрос к задаче. Если модель всё же недоступна (404/503),
        // сами пробуем следующую доступную модель того же провайдера (до 3 запасных),
        // а не падаем сразу в демо-код.
        const retryCandidates = buildModelCandidates(provider, effectiveModel).filter((m) => m !== effectiveModel);
        let raw = '';
        let lastError: any = null;
        const triedModels: string[] = [effectiveModel];
        for (let attempt = 0; attempt < 4; attempt++) {
          const modelToTry = attempt === 0 ? effectiveModel : retryCandidates[attempt - 1];
          if (!modelToTry) break;
          throwIfAborted(signal);
          let streamRaw = '';
          let lastProgressEmit = 0;
          let stageUsage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined;
          try {
            raw = await sendChat({
              provider,
              model: modelToTry,
              systemPrompt: effectiveSystemPrompt,
              temperature: agent.temperature,
              messages: [{
                id: uid('m'),
                role: 'user',
                content: userInput,
                createdAt: Date.now(),
                ...(agent.role === 'coder' && opts.attachments?.length ? { attachments: opts.attachments } : {}),
              }],
              stream: true,
              signal,
              onUsage: (u) => { stageUsage = u; },
              onToken: (token) => {
                streamRaw += token;
                const now = Date.now();
                if (now - lastProgressEmit >= 150) {
                  lastProgressEmit = now;
                  stage.output = previewFromStream(streamRaw, kind);
                  onEvent({ type: 'stage-progress', stage: { ...stage } });
                }
              },
            });
            if (modelToTry !== effectiveModel) {
              stage.model = modelToTry;
              stage.notes = `${stage.notes ? stage.notes + ' ' : ''}Модель ${effectiveModel} не ответила на задачу, автоматически выбрана ${modelToTry}.`;
              onAgentModelResolved?.(agent.id || agent.role, {
                provider: provider.id,
                model: modelToTry,
                status: 'ok',
                message: `Автоподбор при ошибке задачи: выбрана доступная модель ${modelToTry} (не сработали: ${triedModels.join(', ')}).`,
                checkedAt: Date.now(),
              });
              onEvent({ type: 'stage-start', stage: { ...stage } });
            }
            effectiveModel = modelToTry;
            if (stageUsage) {
              stage.usage = withUsageCost(modelToTry, { ...stageUsage, durationMs: Date.now() - (stage.startedAt || Date.now()) });
            }
            break;
          } catch (err: any) {
            lastError = err;
            const kind = classifyProbeError(err).kind;
            triedModels.push(modelToTry);
            // помечаем неудачную модель в настройках агента
            if (kind === 'not_found' || kind === 'temp_unavailable') {
              onAgentModelResolved?.(agent.id || agent.role, {
                provider: provider.id,
                model: modelToTry,
                status: kind,
                message: String(err?.message || err),
                checkedAt: Date.now(),
              });
            }
            if (kind !== 'not_found' && kind !== 'temp_unavailable') break;
            if (attempt >= 3 || !retryCandidates[attempt]) break;
          }
        }
        if (!raw) throw lastError || new Error('Модель не ответила');
        output = kind === 'plan' ? raw.trim() : (parseMultiFileOutput(raw) ? raw.trim() : (extractCode(raw) || raw.trim()));
      }

      previousCode = output;
      stage.output = output;
      stage.status = 'done';
      stage.finishedAt = Date.now();
      onEvent({ type: 'stage-done', stage: { ...stage } });
    } catch (err: any) {
      if (isAbortError(err, signal)) {
        cancelled = true;
        stage.status = 'cancelled';
        stage.notes = 'Остановлено пользователем.';
        stage.finishedAt = Date.now();
        onEvent({ type: 'stage-done', stage: { ...stage } });
        continue;
      }
      stage.status = 'error';
      stage.notes = String(err?.message || err);
      stage.finishedAt = Date.now();
      // fall back to previous or demo so pipeline can continue
      if (!previousCode) {
        previousCode = kind === 'plan'
          ? `# План (демо)\n\nЗадача: ${task}\nЦелевой язык: ${info.name}\nЦелевой файл при Build: ${targetFileName}\n\n- [ ] Уточнить вход и выход программы\n- [ ] Спроектировать функции в файле ${targetFileName}\n- [ ] Реализовать основной сценарий и обработку ошибок\n- [ ] Проверить сборку и запуск на примерах\n\n> Демо-план: чтобы продолжить цепочку.`
          : demoCode(task, language, agent.role);
        stage.output = previousCode;
        stage.notes = (stage.notes || '') + (kind === 'plan' ? ' — использован демо-план, чтобы продолжить цепочку.' : ' — использован демо-код, чтобы продолжить цепочку.');
      } else {
        stage.output = previousCode;
        stage.notes = (stage.notes || '') + ' — использован код с предыдущего этапа.';
      }
      onEvent({ type: 'stage-error', stage: { ...stage } });
    }
  }

  if (cancelled || signal?.aborted) {
    run.finalCode = '';
    run.status = 'cancelled';
  } else if (!run.stages.some((s) => s.status === 'done') && run.stages.some((s) => s.status === 'error')) {
    run.finalCode = kind === 'plan' ? (previousCode.trim() + '\n') : (shouldFormat ? simpleFormat(previousCode) : (previousCode.trim() + '\n'));
    run.status = 'error';
  } else {
    run.finalCode = kind === 'plan' ? (previousCode.trim() + '\n') : (shouldFormat ? simpleFormat(previousCode) : (previousCode.trim() + '\n'));
    run.status = 'done';
  }
  onEvent({ type: 'done', run });
  return run;
}

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      const err: any = new Error('Запрос остановлен.');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err: any = new Error('Запрос остановлен.');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function getDemoResponse(prompt: string): string {
  const p = prompt.toLowerCase();
  if (/привет|здрав/.test(p)) return 'Привет! Я Onix. Я могу помочь с кодом, объяснениями и идеями. Переключись в режим **Агент / Код**, чтобы собрать программу через конвейер из 3 нейросетей (Кодировщик → Проверяющий → Исправлятор).';
  if (/калькулятор/.test(p)) return 'Могу сделать калькулятор. Перейди в режим **🤖 Агент / Код** и напиши, например: `Сделай калькулятор на C++` — я запущу цепочку из 3 агентов и покажу финальный код.';
  return `Я работаю в демо-режиме (API-ключ не задан). \n\nЧтобы получить настоящий ответ от нейросети:\n1. Открой **⚙️ Настройки**\n2. Вставь API-ключ Gemini (бесплатно в Google AI Studio) или другого провайдера\n3. Выбери модель вверху\n\nА пока могу подсказать: твой запрос — "${prompt.slice(0, 120)}". Лучше всего его обработает режим **Агент / Код** для задач с программированием.`;
}
