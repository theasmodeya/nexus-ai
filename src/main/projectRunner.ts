import { shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { killProcessTree } from './store';

let currentProjectRoot: string | null = null;
export function setCurrentProjectRoot(p: string | null): void { currentProjectRoot = p; }
export function getCurrentProjectRoot(): string | null { return currentProjectRoot; }
export const PROJECT_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-electron', 'release', '.nexus-build']);
export const PROJECT_TREE_EXTS = new Set(['.cpp', '.hpp', '.h', '.c', '.cs', '.csproj', '.sln', '.py', '.md', '.txt', '.json', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.html', '.css', '.sh', '.rs', '.go', '.java']);

export interface ProjectEntry { path: string; name: string; isDir: boolean; }

export function resolveInsideRoot(root: string, rel: string): string {
  const resolvedRoot = path.resolve(root);
  const clean = String(rel || '').replace(/^\.\//, '');
  const resolved = path.resolve(resolvedRoot, clean);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error('Путь выходит за пределы папки проекта');
  }
  return resolved;
}

export function scanProjectTree(root: string): ProjectEntry[] {
  const out: ProjectEntry[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= 800 || depth > 4) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= 800) return;
      if (e.isDirectory()) {
        if (PROJECT_SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        out.push({ path: path.relative(root, path.join(dir, e.name)), name: e.name, isDir: true });
        walk(path.join(dir, e.name), depth + 1);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (PROJECT_TREE_EXTS.has(ext)) {
          out.push({ path: path.relative(root, path.join(dir, e.name)), name: e.name, isDir: false });
        }
      }
    }
  };
  walk(root, 0);
  return out;
}

interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; }

export function runChildProcess(cmd: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number }): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const done = (r: RunResult) => { if (!settled) { settled = true; resolve(r); } };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true });
    } catch (e: any) {
      done({ code: -1, stdout, stderr: String(e?.message || e), timedOut: false });
      return;
    }
    const timer = setTimeout(() => { timedOut = true; killProcessTree(child); }, opts.timeoutMs);
    child.stdout?.on('data', (d) => { if (stdout.length < 200000) stdout += String(d); });
    child.stderr?.on('data', (d) => { if (stderr.length < 200000) stderr += String(d); });
    child.on('error', (e: any) => { clearTimeout(timer); done({ code: -1, stdout, stderr: stderr + String(e?.message || e), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); done({ code, stdout, stderr, timedOut }); });
    try {
      child.stdin?.end(opts.input || '');
    } catch {}
  });
}

export async function runProjectFile(rel: string, input: string): Promise<{ ok: boolean; output: string; error?: string }> {
  if (!currentProjectRoot) return { ok: false, output: '', error: 'Сначала открой папку проекта' };
  const root = currentProjectRoot;
  let abs: string;
  try { abs = resolveInsideRoot(root, rel); } catch (e: any) { return { ok: false, output: '', error: String(e?.message || e) }; }
  if (!fs.existsSync(abs)) return { ok: false, output: '', error: `Файл не найден: ${rel}` };
  const ext = path.extname(abs).toLowerCase();

  if (ext === '.py') {
    // На Windows сначала пробуем лаунчер `py` (python из PATH часто оказывается
    // заглушкой Microsoft Store, которая завершается с ошибкой «not found»).
    let r = await runChildProcess('py', [abs], { cwd: root, input, timeoutMs: 15000 });
    const looksMissing = (x: RunResult) => x.code === -1 || x.code === 9009 || /ENOENT|was not found|не удается/i.test(x.stdout + x.stderr);
    if (looksMissing(r)) {
      const r2 = await runChildProcess('python', [abs], { cwd: root, input, timeoutMs: 15000 });
      if (!looksMissing(r2) || r2.code === 0) r = r2;
    }
    return { ok: r.code === 0, output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim(), error: r.timedOut ? 'Таймаут запуска (15 с)' : undefined };
  }

  if (ext === '.cpp' || ext === '.hpp' || ext === '.c') {
    const buildDir = path.join(root, '.nexus-build');
    fs.mkdirSync(buildDir, { recursive: true });
    const exe = path.join(buildDir, 'app.exe');
    let compile = await runChildProcess('g++', ['-std=c++17', abs, '-o', exe], { cwd: root, timeoutMs: 60000 });
    if (compile.code === -1) {
      // g++ не найден — пробуем clang++
      const alt = await runChildProcess('clang++', ['-std=c++17', abs, '-o', exe], { cwd: root, timeoutMs: 60000 });
      if (alt.code !== -1) compile = alt;
    }
    if (compile.code !== 0) {
      return { ok: false, output: compile.stderr || compile.stdout, error: 'Ошибка компиляции C++ (нужен установленный g++ или clang++)' };
    }
    const run = await runChildProcess(exe, [], { cwd: root, input, timeoutMs: 15000 });
    return { ok: run.code === 0, output: (run.stdout + (run.stderr ? '\n' + run.stderr : '')).trim(), error: run.timedOut ? 'Таймаут запуска (15 с)' : undefined };
  }

  if (ext === '.cs') {
    // dotnet run без проекта не работает — ищем .csproj в корне проекта.
    let proj: string | null = null;
    try {
      const found = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.csproj'));
      if (found.length) proj = path.join(root, found[0].name);
    } catch {}
    if (!proj) {
      // Одиночный .cs файл: собираем временный консольный проект в .nexus-build/csharp-run
      // и запускаем уже его (сам проект пользователя не трогаем).
      const tmpDir = path.join(root, '.nexus-build', 'csharp-run');
      fs.mkdirSync(tmpDir, { recursive: true });
      const tmpProj = fs.readdirSync(tmpDir).find((n) => n.toLowerCase().endsWith('.csproj'));
      if (!tmpProj) {
        const created = await runChildProcess('dotnet', ['new', 'console', '-o', tmpDir, '--force'], { cwd: root, timeoutMs: 120000 });
        if (created.code !== 0) {
          return { ok: false, output: (created.stderr || created.stdout || '').trim(), error: 'Не удалось создать временный C# проект (нужен установленный dotnet SDK)' };
        }
      }
      try { fs.copyFileSync(abs, path.join(tmpDir, 'Program.cs')); } catch (e: any) {
        return { ok: false, output: '', error: `Не удалось подготовить файл для запуска: ${String(e?.message || e)}` };
      }
      const tmpProjPath = path.join(tmpDir, fs.readdirSync(tmpDir).find((n) => n.toLowerCase().endsWith('.csproj')) || '');
      const runTmp = await runChildProcess('dotnet', ['run', '--project', tmpProjPath], { cwd: root, input, timeoutMs: 90000 });
      return { ok: runTmp.code === 0, output: (runTmp.stdout + (runTmp.stderr ? '\n' + runTmp.stderr : '')).trim(), error: runTmp.timedOut ? 'Таймаут запуска (90 с)' : undefined };
    }
    const run = await runChildProcess('dotnet', ['run', '--project', proj], { cwd: root, input, timeoutMs: 90000 });
    return { ok: run.code === 0, output: (run.stdout + (run.stderr ? '\n' + run.stderr : '')).trim(), error: run.timedOut ? 'Таймаут запуска (90 с)' : undefined };
  }

  if (ext === '.html' || ext === '.htm') {
    const err = await shell.openPath(abs);
    return err ? { ok: false, output: '', error: err } : { ok: true, output: `Открыто в браузере: ${path.basename(abs)}` };
  }

  if (ext === '.js' || ext === '.mjs') {
    const r = await runChildProcess('node', [abs], { cwd: root, input, timeoutMs: 15000 });
    return { ok: r.code === 0, output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim(), error: r.timedOut ? 'Таймаут запуска (15 с)' : undefined };
  }

  if (ext === '.ts') {
    const r = await runChildProcess('npx.cmd', ['tsx', abs], { cwd: root, input, timeoutMs: 60000 });
    return { ok: r.code === 0, output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim(), error: r.timedOut ? 'Таймаут запуска (60 с)' : undefined };
  }

  if (ext === '.sh') {
    const r = await runChildProcess('bash', [abs], { cwd: root, input, timeoutMs: 15000 });
    return { ok: r.code === 0, output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim(), error: r.timedOut ? 'Таймаут запуска (15 с)' : r.code === -1 ? 'bash не найден (нужен Git Bash или WSL)' : undefined };
  }

  if (ext === '.go') {
    const r = await runChildProcess('go', ['run', abs], { cwd: root, input, timeoutMs: 60000 });
    return { ok: r.code === 0, output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim(), error: r.timedOut ? 'Таймаут запуска (60 с)' : undefined };
  }

  if (ext === '.rs') {
    const buildDir = path.join(root, '.nexus-build');
    fs.mkdirSync(buildDir, { recursive: true });
    const exe = path.join(buildDir, 'app.exe');
    const compile = await runChildProcess('rustc', [abs, '-o', exe], { cwd: root, timeoutMs: 90000 });
    if (compile.code !== 0) return { ok: false, output: compile.stderr || compile.stdout, error: 'Ошибка компиляции Rust (нужен установленный rustc)' };
    const run = await runChildProcess(exe, [], { cwd: root, input, timeoutMs: 15000 });
    return { ok: run.code === 0, output: (run.stdout + (run.stderr ? '\n' + run.stderr : '')).trim(), error: run.timedOut ? 'Таймаут запуска (15 с)' : undefined };
  }

  if (ext === '.java') {
    const className = path.basename(abs, ext);
    const compile = await runChildProcess('javac', [abs], { cwd: root, timeoutMs: 60000 });
    if (compile.code !== 0) return { ok: false, output: compile.stderr || compile.stdout, error: 'Ошибка компиляции Java (нужен JDK)' };
    const run = await runChildProcess('java', ['-cp', path.dirname(abs), className], { cwd: root, input, timeoutMs: 15000 });
    return { ok: run.code === 0, output: (run.stdout + (run.stderr ? '\n' + run.stderr : '')).trim(), error: run.timedOut ? 'Таймаут запуска (15 с)' : undefined };
  }

  return { ok: false, output: '', error: `Запуск поддерживается для .cpp, .py, .cs, .js, .ts, .html, .sh, .rs, .go и .java файлов (этот: ${ext || 'без расширения'})` };
}

export function writeSourceToBuild(root: string, rel: string, content: string): string {
  const cleanAbs = resolveInsideRoot(root, rel);
  const cleanRel = path.relative(root, cleanAbs);
  const target = resolveInsideRoot(root, `.nexus-build/src/${cleanRel.split(path.sep).join('/')}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf-8');
  return target;
}

export async function compileSourceFile(rel: string, content: string): Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }> {
  if (!currentProjectRoot) return { ok: false, output: '', error: 'Сначала открой папку проекта' };
  const root = currentProjectRoot;
  let abs: string;
  try {
    abs = writeSourceToBuild(root, rel, content);
  } catch (e: any) {
    return { ok: false, output: '', error: String(e?.message || e) };
  }
  const ext = path.extname(abs).toLowerCase();
  const fmt = (r: RunResult) => (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim();

  if (ext === '.cpp' || ext === '.hpp' || ext === '.c') {
    const exe = path.join(root, '.nexus-build', 'app.exe');
    let compile = await runChildProcess('g++', ['-std=c++17', abs, '-o', exe], { cwd: root, timeoutMs: 60000 });
    if (compile.code === -1) {
      const alt = await runChildProcess('clang++', ['-std=c++17', abs, '-o', exe], { cwd: root, timeoutMs: 60000 });
      if (alt.code !== -1) compile = alt;
    }
    return compile.code === 0
      ? { ok: true, output: fmt(compile) }
      : { ok: false, output: fmt(compile), error: 'Ошибка компиляции C++ (нужен g++ или clang++)' };
  }
  if (ext === '.py') {
    let r = await runChildProcess('py', ['-m', 'py_compile', abs], { cwd: root, timeoutMs: 30000 });
    if (r.code === -1 || /was not found|ENOENT/i.test(r.stdout + r.stderr)) {
      r = await runChildProcess('python', ['-m', 'py_compile', abs], { cwd: root, timeoutMs: 30000 });
    }
    return r.code === 0 ? { ok: true, output: fmt(r) } : { ok: false, output: fmt(r), error: 'Ошибка синтаксиса Python' };
  }
  if (ext === '.cs') {
    const tmpDir = path.join(root, '.nexus-build', 'csharp-run');
    fs.mkdirSync(tmpDir, { recursive: true });
    if (!fs.readdirSync(tmpDir).some((n) => n.toLowerCase().endsWith('.csproj'))) {
      const created = await runChildProcess('dotnet', ['new', 'console', '-o', tmpDir, '--force'], { cwd: root, timeoutMs: 120000 });
      if (created.code !== 0) return { ok: false, output: fmt(created), error: 'Не удалось создать временный C# проект (нужен dotnet SDK)' };
    }
    fs.copyFileSync(abs, path.join(tmpDir, 'Program.cs'));
    const projName = fs.readdirSync(tmpDir).find((n) => n.toLowerCase().endsWith('.csproj'));
    const build = await runChildProcess('dotnet', ['build', '--project', path.join(tmpDir, projName || ''), '-v', 'q'], { cwd: root, timeoutMs: 120000 });
    return build.code === 0 ? { ok: true, output: fmt(build) } : { ok: false, output: fmt(build), error: 'Ошибка сборки C#' };
  }
  if (ext === '.js' || ext === '.mjs') {
    const r = await runChildProcess('node', ['--check', abs], { cwd: root, timeoutMs: 30000 });
    return r.code === 0 ? { ok: true, output: fmt(r) } : { ok: false, output: fmt(r), error: 'Ошибка синтаксиса JavaScript' };
  }
  if (ext === '.rs') {
    const exe = path.join(root, '.nexus-build', 'app.exe');
    const r = await runChildProcess('rustc', [abs, '-o', exe], { cwd: root, timeoutMs: 90000 });
    return r.code === 0 ? { ok: true, output: fmt(r) } : { ok: false, output: fmt(r), error: 'Ошибка компиляции Rust (нужен rustc)' };
  }
  if (ext === '.go') {
    const r = await runChildProcess('go', ['vet', abs], { cwd: root, timeoutMs: 60000 });
    return r.code === 0 ? { ok: true, output: fmt(r) } : { ok: false, output: fmt(r), error: 'Ошибка проверки Go' };
  }
  if (ext === '.java') {
    const r = await runChildProcess('javac', [abs], { cwd: root, timeoutMs: 60000 });
    return r.code === 0 ? { ok: true, output: fmt(r) } : { ok: false, output: fmt(r), error: 'Ошибка компиляции Java (нужен JDK)' };
  }
  if (ext === '.sh') {
    const r = await runChildProcess('bash', ['-n', abs], { cwd: root, timeoutMs: 30000 });
    return r.code === 0 ? { ok: true, output: fmt(r) } : { ok: false, output: fmt(r), error: 'Ошибка синтаксиса Bash' };
  }
  return { ok: true, skipped: true, output: '' };
}

export async function compileFilesSource(files: { path: string; content: string }[], primaryRel: string): Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }> {
  if (!currentProjectRoot) return { ok: false, output: '', error: 'Сначала открой папку проекта' };
  const root = currentProjectRoot;
  try {
    for (const f of files) {
      writeSourceToBuild(root, f.path, f.content);
    }
  } catch (e: any) {
    return { ok: false, output: '', error: String(e?.message || e) };
  }
  const primary = files.find((f) => f.path === primaryRel) || files[0];
  if (!primary) return { ok: false, output: '', error: 'Нет файлов для компиляции' };
  // Главный файл уже записан вместе со всеми соседними — компилятор найдёт заголовки/модули рядом.
  return compileSourceFile(primary.path, primary.content);
}

export async function runSourceFile(rel: string, content: string, input: string): Promise<{ ok: boolean; output: string; error?: string }> {
  if (!currentProjectRoot) return { ok: false, output: '', error: 'Сначала открой папку проекта' };
  try {
    const abs = writeSourceToBuild(currentProjectRoot, rel, content);
    const relInBuild = path.relative(currentProjectRoot, abs).split(path.sep).join('/');
    return runProjectFile(relInBuild, input);
  } catch (e: any) {
    return { ok: false, output: '', error: String(e?.message || e) };
  }
}

export async function runProjectTests(): Promise<{ ran: boolean; ok: boolean; command?: string; output: string; error?: string }> {
  if (!currentProjectRoot) return { ran: false, ok: false, output: '', error: 'Сначала открой папку проекта' };
  const root = currentProjectRoot;
  // npm test / npm run test
  try {
    const pkgPath = path.join(root, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      const testScript = String(pkg?.scripts?.test || '');
      if (testScript && !/no test specified/i.test(testScript)) {
        const r = await runChildProcess('npm.cmd', ['test'], { cwd: root, timeoutMs: 180000 });
        return { ran: true, ok: r.code === 0, command: 'npm test', output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim() };
      }
    }
  } catch {}
  // go test
  if (fs.existsSync(path.join(root, 'go.mod'))) {
    const r = await runChildProcess('go', ['test', './...'], { cwd: root, timeoutMs: 180000 });
    return { ran: true, ok: r.code === 0, command: 'go test ./...', output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim() };
  }
  // cargo test
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) {
    const r = await runChildProcess('cargo', ['test'], { cwd: root, timeoutMs: 300000 });
    return { ran: true, ok: r.code === 0, command: 'cargo test', output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim() };
  }
  // pytest, если есть тесты или конфиг
  const hasPyTests = (() => {
    try {
      if (fs.existsSync(path.join(root, 'pytest.ini')) || fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'setup.cfg'))) return true;
      const walk = (dir: string, depth: number): boolean => {
        if (depth > 3) return false;
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.isDirectory()) { if (!['node_modules', '.git', '.nexus-build'].includes(e.name) && walk(path.join(dir, e.name), depth + 1)) return true; }
          else if (/^test_.*\.py$|_test\.py$/.test(e.name)) return true;
        }
        return false;
      };
      return walk(root, 0);
    } catch { return false; }
  })();
  if (hasPyTests) {
    let r = await runChildProcess('py', ['-m', 'pytest', '-q', root], { cwd: root, timeoutMs: 180000 });
    if (r.code === -1 || /No module named pytest/i.test(r.stdout + r.stderr)) {
      r = await runChildProcess('python', ['-m', 'pytest', '-q', root], { cwd: root, timeoutMs: 180000 });
    }
    if (r.code === -1 && /ENOENT|was not found/i.test(r.stdout + r.stderr)) {
      return { ran: false, ok: false, output: r.stderr, error: 'pytest не найден (нужен установленный Python с pytest)' };
    }
    return { ran: true, ok: r.code === 0, command: 'pytest -q', output: (r.stdout + (r.stderr ? '\n' + r.stderr : '')).trim() };
  }
  return { ran: false, ok: true, output: '' };
}

export async function gitRun(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  if (!currentProjectRoot) return { code: -1, stdout: '', stderr: 'Папка проекта не открыта' };
  return runChildProcess('git', ['-C', currentProjectRoot, ...args], { cwd: currentProjectRoot, timeoutMs: 60000 });
}

export async function gitStatusEntries(): Promise<{ isRepo: boolean; entries: { path: string; code: string }[] }> {
  if (!currentProjectRoot) return { isRepo: false, entries: [] };
  const r = await gitRun(['status', '--porcelain']);
  if (r.code !== 0) return { isRepo: false, entries: [] };
  const entries = r.stdout.split(/\r?\n/).filter(Boolean).map((line) => ({
    code: line.slice(0, 2).trim() || '??',
    path: line.slice(3).trim().replace(/^"|"$/g, ''),
  }));
  return { isRepo: true, entries };
}

export function searchProjectFiles(query: string): { path: string; line: number; text: string }[] {
  if (!currentProjectRoot || !query.trim()) return [];
  const q = query.toLowerCase();
  const exts = PROJECT_TREE_EXTS;
  const out: { path: string; line: number; text: string }[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= 200 || depth > 5) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= 200) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (PROJECT_SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        walk(full, depth + 1);
      } else if (e.isFile() && exts.has(path.extname(e.name).toLowerCase())) {
        try {
          const st = fs.statSync(full);
          if (st.size > 512 * 1024) continue;
          const lines = fs.readFileSync(full, 'utf-8').split(/\r?\n/);
          lines.forEach((line, i) => {
            if (out.length < 200 && line.toLowerCase().includes(q)) {
              out.push({ path: path.relative(currentProjectRoot as string, full).split(path.sep).join('/'), line: i + 1, text: line.trim().slice(0, 200) });
            }
          });
        } catch {}
      }
    }
  };
  walk(currentProjectRoot, 0);
  return out;
}

// ---------- Обновления приложения (только вручную, по кнопке) ----------
