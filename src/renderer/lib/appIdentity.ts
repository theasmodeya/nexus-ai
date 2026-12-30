import type { LanguageId } from '../types';

export interface DetectedAppIdentity {
  /** Папка приложения внутри «Проектов Onix» (транслит, безопасна для ФС). */
  folder: string;
  /** Человекочитаемое название приложения из запроса. */
  title: string;
  /** Отношение файлов проекта: entry — главный файл, остальные — support/index/css/js и т.п. */
  files: string[];
}

const STOP = new Set([
  'сделай','сделать','напиши','написать','создай','создать','разработай','разработать','реализуй','реализовать',
  'приложение','приложения','программу','программа','программы','проект','проекта','сайт','сайта','страницу','страница',
  'на','для','по','из','в','во','с','со','и','а','это','этот','эта','эти','такой','такая','такие','какое','какая','какие',
  'очень','просто','полностью','готовое','готовый','полноценное','нормальное','хорошее','красивое','современное',
  'калькулятор','calculator','программу','программа','приложение','приложения','игра','игру','играю',
  'язык','языке','код','кода','скрипт','скрипты','веб','web','app','application','program','project',
]);

function cleanWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-_]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

function titleCaseWord(word: string): string {
  if (!word) return word;
  return word[0].toLocaleUpperCase('ru-RU') + word.slice(1);
}

function translitWord(word: string): string {
  const map: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
    х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  return Array.from(word.toLowerCase()).map((ch) => map[ch] ?? ch).join('');
}

function slugify(words: string[]): string {
  const slug = words
    .map((w) => translitWord(w))
    .join('-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42)
    .replace(/-$/g, '');
  return slug || 'my-app';
}

function filesForLanguage(language: LanguageId, entry: string): string[] {
  switch (language) {
    case 'html':
      return ['index.html', 'styles.css', 'script.js', 'README.md'];
    case 'python':
      return ['main.py', 'requirements.txt', 'README.md'];
    case 'csharp':
      return ['Program.cs', 'README.md'];
    case 'cpp':
      return ['main.cpp', 'README.md'];
    case 'javascript':
      return ['index.html', 'styles.css', 'script.js', 'README.md'];
    case 'typescript':
      return ['index.html', 'styles.css', 'script.js', 'README.md'];
    default:
      return [entry, 'README.md'];
  }
}

export function detectAppIdentity(task: string, language: LanguageId, entryFile: string): DetectedAppIdentity {
  const original = String(task || '').trim();
  const lower = original.toLowerCase();

  let title = '';
  const quoted = original.match(/[«""]([^""»]{2,60})[»""]/);
  if (quoted) title = quoted[1].trim();

  if (!title && /(приложени|программ|проект|сайт|игр|бот|сервис|приложение)/i.test(lower)) {
    const after = lower
      .replace(/^(?:сделай|напиши|создай|разработай|реализуй)\s+/i, '')
      .replace(/\b(?:на\s+)?(?:c\+\+|cpp|python|питон|c#|csharp|javascript|typescript|html|css|bash|rust|golang|java)\b/gi, '')
      .trim();
    const words = cleanWords(after).slice(0, 4);
    if (words.length) title = words.map(titleCaseWord).join(' ');
  }

  if (!title) {
    const known: Array<[RegExp, string]> = [
      [/калькулятор|calculator/i, 'Калькулятор'],
      [/сортиров|sort/i, 'Сортировка'],
      [/замет|note|todo/i, 'Заметки'],
      [/чат|chat/i, 'Чат'],
      [/конвертер|convert/i, 'Конвертер'],
      [/матриц|matrix/i, 'Матрицы'],
      [/игр|game/i, 'Игра'],
      [/сайт|лендинг|landing|website/i, 'Сайт'],
    ];
    const found = known.find(([re]) => re.test(lower));
    title = found ? found[1] : 'Моё приложение';
  }

  const words = cleanWords(title);
  const folder = words.length ? slugify(words) : slugify([title]);
  const files = filesForLanguage(language, entryFile);
  return { folder, title, files };
}

export function appFilePaths(identity: DetectedAppIdentity): string[] {
  return identity.files.map((f) => `${identity.folder}/${f}`);
}

export function entryPathFor(identity: DetectedAppIdentity): string {
  return `${identity.folder}/${identity.files[0]}`;
}

export function readmeContent(identity: DetectedAppIdentity): string {
  const fileList = identity.files.map((f) => `- \`${f}\``).join('\n');
  return `# ${identity.title}\n\nПриложение создано в Onix.\n\n## Файлы\n${fileList}\n\n## Запуск\nОткрой главный файл проекта и запусти его из Onix или своим инструментом.\n`;
}

export interface AppOutputFile {
  path: string;
  content: string;
}

function supplementalContent(file: string, identity: DetectedAppIdentity): string {
  const base = file.split('/').pop() || file;
  if (base === 'README.md') return readmeContent(identity);
  if (base === 'requirements.txt') return `# Зависимости приложения «${identity.title}»\n# Если понадобятся внешние пакеты — добавь их построчно.\n`;
  if (base === 'styles.css') return `/* ${identity.title}: стили */\n`;
  if (base === 'script.js') return `// ${identity.title}\n`;
  if (base === 'index.html') {
    return `<!doctype html>\n<html lang="ru">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>${identity.title}</title>\n  <link rel="stylesheet" href="styles.css" />\n</head>\n<body>\n  <h1>${identity.title}</h1>\n  <script src="script.js"></script>\n</body>\n</html>\n`;
  }
  if (/\.(cpp|cc|cxx)$/i.test(base)) return `// ${identity.title}\n#include <iostream>\n\nint main() {\n    std::cout << "${identity.title}\\n";\n    return 0;\n}\n`;
  if (/\.py$/i.test(base)) return `# ${identity.title}\n\ndef main():\n    print("${identity.title}")\n\n\nif __name__ == "__main__":\n    main()\n`;
  if (/\.cs$/i.test(base)) return `// ${identity.title}\nusing System;\n\nclass Program\n{\n    static void Main()\n    {\n        Console.WriteLine("${identity.title}");\n    }\n}\n`;
  return '';
}

/**
 * Приводит вывод модели к структуре приложения: всё в папке приложения,
 * главный файл на месте, недостающие файлы комплекта дополняются заглушками.
 */
export function normalizeAppFiles(files: AppOutputFile[], identity: DetectedAppIdentity): AppOutputFile[] {
  const prefix = `${identity.folder}/`;
  const byPath = new Map<string, AppOutputFile>();
  for (const f of files) {
    const clean = f.path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!clean || clean.split('/').includes('..')) continue;
    const rel = clean.startsWith(prefix) ? clean : prefix + clean.replace(/^Проекты Onix\//i, '');
    byPath.set(rel, { path: rel, content: f.content.endsWith('\n') || !f.content ? f.content : f.content + '\n' });
  }
  const entryRel = prefix + identity.files[0];
  if (!byPath.has(entryRel)) {
    const entryBase = identity.files[0];
    const entryExt = entryBase.slice(entryBase.lastIndexOf('.')).toLowerCase();
    const candidateKey = [...byPath.keys()].find((k) => (k.split('/').pop() || '') === entryBase)
      || [...byPath.keys()].find((k) => k.toLowerCase().endsWith(entryExt) && !/styles\.css$|script\.js$|readme\.md$/i.test(k));
    if (candidateKey) {
      const cand = byPath.get(candidateKey)!;
      byPath.delete(candidateKey);
      byPath.set(entryRel, { ...cand, path: entryRel });
    } else {
      byPath.set(entryRel, { path: entryRel, content: supplementalContent(entryRel, identity) });
    }
  }
  for (const name of identity.files) {
    const rel = prefix + name;
    if (!byPath.has(rel)) byPath.set(rel, { path: rel, content: supplementalContent(rel, identity) });
  }
  const ordered: AppOutputFile[] = [];
  for (const name of identity.files) {
    const rel = prefix + name;
    const f = byPath.get(rel);
    if (f) { ordered.push(f); byPath.delete(rel); }
  }
  ordered.push(...byPath.values());
  return ordered;
}

export function appInstruction(identity: DetectedAppIdentity): string {
  const paths = appFilePaths(identity);
  return [
    `Это приложение «${identity.title}». Все его файлы должны лежать в папке ${identity.folder}/ внутри папки «Проекты Onix».`,
    `Выведи КАЖДЫЙ файл приложения отдельно в формате === FILE: <путь> ===, пути — именно такие: ${paths.join(', ')}.`,
    `Главный файл запуска: ${entryPathFor(identity)}. Не выводи файлы без папки приложения и не добавляй лишних путей вне неё.`,
  ].join('\n');
}

export function filesToProtocol(files: AppOutputFile[]): string {
  return files.map((f) => `=== FILE: ${f.path} ===\n${f.content}`).join('\n');
}
