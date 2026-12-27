import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, type IpcMainInvokeEvent } from 'electron';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { autoUpdater } from 'electron-updater';
import {
  getPhoneStatus,
  initPhoneServer,
  revokeAllPhoneDevices,
  revokePhoneDevice,
  rotatePhoneCodeNow,
  setPhoneEnabled,
  setPhoneInterval,
  stopPhoneServer,
} from './phoneServer';
import { findCodeEntry, loadCodePlugin, previewCodePlugin, runChatMessageHooks, unloadCodePlugin } from './opencodePlugins';
import { isSafeExternalUrl, isTrustedAppUrl } from './hardening';

const isDev = !app.isPackaged;

function openExternalSafe(url: string): boolean {
  if (!isSafeExternalUrl(url)) return false;
  void shell.openExternal(url);
  return true;
}

function killProcessTree(child: ReturnType<typeof spawn>): void {
  try {
    const pid = child.pid;
    if (process.platform === 'win32' && pid) {
      spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      return;
    }
  } catch {}
  try { child.kill('SIGKILL'); } catch {}
}

function getStorePath() {
  return path.join(app.getPath('userData'), 'nexus-store.json');
}

function encryptStateForDisk(data: Record<string, unknown>): Record<string, unknown> {
  try {
    const clone: any = JSON.parse(JSON.stringify(data));
    const providers = clone?.state?.settings?.providers;
    if (Array.isArray(providers)) {
      const canEncrypt = safeStorage.isEncryptionAvailable();
      for (const p of providers) {
        const key = String(p?.apiKey || '');
        if (!key || key.startsWith('__nexus_')) continue;
        try {
          p.apiKey = canEncrypt
            ? '__nexus_enc__:' + safeStorage.encryptString(key).toString('base64')
            : '__nexus_plain__:' + Buffer.from(key, 'utf-8').toString('base64');
        } catch {}
      }
    }
    return clone;
  } catch {
    return data;
  }
}

function decryptStateFromDisk(data: Record<string, unknown>): Record<string, unknown> {
  try {
    const clone: any = JSON.parse(JSON.stringify(data));
    const providers = clone?.state?.settings?.providers;
    if (Array.isArray(providers)) {
      for (const p of providers) {
        const v = String(p?.apiKey || '');
        if (v.startsWith('__nexus_enc__:')) {
          try { p.apiKey = safeStorage.decryptString(Buffer.from(v.slice('__nexus_enc__:'.length), 'base64')); } catch { p.apiKey = ''; }
        } else if (v.startsWith('__nexus_plain__:')) {
          try { p.apiKey = Buffer.from(v.slice('__nexus_plain__:'.length), 'base64').toString('utf-8'); } catch { p.apiKey = ''; }
        }
      }
    }
    return clone;
  } catch {
    return data;
  }
}

function readStore(): Record<string, unknown> {
  try {
    const p = getStorePath();
    if (!fs.existsSync(p)) return {};
    return decryptStateFromDisk(JSON.parse(fs.readFileSync(p, 'utf-8')));
  } catch {
    return {};
  }
}

function writeStore(data: Record<string, unknown>) {
  const dir = path.dirname(getStorePath());
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.nexus-store.tmp-${process.pid}`);
  fs.writeFileSync(tmp, JSON.stringify(encryptStateForDisk(data), null, 2), 'utf-8');
  fs.renameSync(tmp, getStorePath());
}

const PLUGIN_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-electron', 'build', 'release', '.vite', '__pycache__']);

interface FoundPlugin {
  path: string;
  manifest: any;
  error?: string;
}

function getUserPluginsDir(): string {
  return path.join(app.getPath('userData'), 'plugins');
}

function readPluginFolder(dir: string): FoundPlugin {
  const manifestPath = path.join(dir, 'plugin.json');
  try {
    const raw = fs.readFileSync(manifestPath, 'utf-8');
    if (raw.length > 512 * 1024) return { path: dir, manifest: null, error: 'plugin.json слишком большой (>512 КБ)' };
    const manifest = JSON.parse(raw);
    return { path: dir, manifest };
  } catch (e: any) {
    return { path: dir, manifest: null, error: `Не удалось прочитать манифест: ${e?.message || e}` };
  }
}

/** Папка/файл плагина: сначала plugin.json, иначе OpenCode-стиль кодовый плагин (.js/.cjs/.mjs). */
async function resolveFolderPlugin(target: string, executeCode = false): Promise<FoundPlugin | null> {
  const dirIsFile = (() => { try { return fs.statSync(target).isFile(); } catch { return false; } })();
  if (!dirIsFile && fs.existsSync(path.join(target, 'plugin.json'))) return readPluginFolder(target);
  const entry = findCodeEntry(target);
  if (entry) {
    if (!executeCode) {
      const preview = previewCodePlugin(target);
      return preview ? { path: target, manifest: preview } : null;
    }
    const loaded = await loadCodePlugin(target);
    return { path: target, manifest: loaded.manifest, error: loaded.error };
  }
  return null;
}

async function scanForPlugins(root: string, maxDepth: number, results: FoundPlugin[], state: { visited: number }) {
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (results.length >= 200 || state.visited > 8000) return;
    state.visited++;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === 'plugin.json') || findCodeEntry(dir)) {
      const found = await resolveFolderPlugin(dir);
      if (found) results.push(found);
      return; // внутрь плагина не спускаемся
    }
    if (depth >= maxDepth) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (PLUGIN_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      await walk(path.join(dir, entry.name), depth + 1);
      if (results.length >= 200 || state.visited > 8000) return;
    }
  };
  await walk(root, 0);
}

function defaultDiscoverRoots(): string[] {
  const roots: string[] = [];
  const push = (p: string) => {
    if (p && !roots.includes(p)) roots.push(p);
  };
  push(path.join(app.getAppPath(), 'plugins'));
  push(path.join(app.getAppPath(), 'plugins-examples'));
  try { push(app.getPath('documents')); } catch {}
  try { push(app.getPath('desktop')); } catch {}
  try { push(app.getPath('downloads')); } catch {}
  push(getUserPluginsDir());
  return roots;
}

async function listInstalledPluginsRaw(): Promise<FoundPlugin[]> {
  const dir = getUserPluginsDir();
  const out: FoundPlugin[] = [];
  try {
    if (!fs.existsSync(dir)) return out;
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (fs.existsSync(path.join(full, 'plugin.json')) || findCodeEntry(full)) {
          const found = await resolveFolderPlugin(full);
          if (found) out.push(found);
        }
      } else if (entry.isFile() && /\.(js|cjs|mjs)$/i.test(entry.name) && !entry.name.startsWith('.')) {
        // одиночный OpenCode-стиль файл прямо в папке плагинов (как .opencode/plugins/*.js)
        const found = await resolveFolderPlugin(full);
        if (found) out.push(found);
      }
    }
  } catch {}
  return out;
}

async function installPluginFromFolder(srcPath: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
  try {
    const src = path.resolve(srcPath);
    if (!fs.existsSync(src)) return { ok: false, error: 'Путь не существует' };
    if (fs.lstatSync(src).isSymbolicLink()) return { ok: false, error: 'Символьные ссылки нельзя устанавливать как плагины' };
    const srcIsFile = fs.statSync(src).isFile();
    const found = await resolveFolderPlugin(src);
    if (!found?.manifest && !found) {
      return { ok: false, error: srcIsFile ? 'Файл должен быть .js/.cjs/.mjs OpenCode-плагином' : 'В выбранной папке нет ни plugin.json, ни OpenCode JS-плагина (index.js/plugin.js/server.js)' };
    }
    if (!found!.manifest) return { ok: false, error: found!.error || 'Некорректный манифест' };
    const id = String(found!.manifest.id || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) || id.includes('..')) {
      return { ok: false, error: `Некорректный id плагина: "${id}"` };
    }
    const destRoot = getUserPluginsDir();
    const dest = path.join(destRoot, id);
    const destResolvedRoot = path.resolve(destRoot);
    if (!path.resolve(dest).startsWith(destResolvedRoot + path.sep)) {
      return { ok: false, error: 'Недопустимый путь установки' };
    }
    const resolvedSrc = path.resolve(src);
    const resolvedDest = path.resolve(dest);
    if (resolvedSrc === resolvedDest || resolvedSrc.startsWith(resolvedDest + path.sep)) {
      return { ok: false, error: 'Нельзя обновить плагин из его собственной установленной папки' };
    }
    if (fs.existsSync(dest)) {
      if (!allowReplace) return { ok: false, error: `Плагин "${id}" уже установлен` };
      fs.rmSync(dest, { recursive: true, force: true });
    }
    fs.mkdirSync(destRoot, { recursive: true });
    if (srcIsFile) {
      fs.mkdirSync(dest, { recursive: true });
      fs.copyFileSync(src, path.join(dest, path.basename(src)));
    } else {
      fs.cpSync(src, dest, {
        recursive: true,
        filter: (source) => {
          const base = path.basename(source);
          if (PLUGIN_SKIP_DIRS.has(base)) return false;
          try {
            const st = fs.statSync(source);
            if (st.isFile() && st.size > 5 * 1024 * 1024) return false;
          } catch {}
          return true;
        },
      });
    }
    // перечитываем уже из установленной папки — там storage пишется рядом с плагином
    // Исполнение кода происходит только после явного действия «Установить».
    const installed = await resolveFolderPlugin(dest, true);
    return { ok: true, path: dest, manifest: installed?.manifest ?? found!.manifest, ...(installed?.error ? { error: installed.error } : {}) };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

// ---------- Каталог плагинов: скачивание манифестов и индексов ----------

async function fetchTextCapped(urlStr: string, maxBytes = 512 * 1024): Promise<{ ok: boolean; text?: string; error?: string }> {
  let u: URL;
  try {
    u = new URL(String(urlStr || '').trim());
  } catch {
    return { ok: false, error: 'Некорректный URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'Разрешены только HTTPS-ссылки' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(u.toString(), {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Onix plugin catalog', Accept: 'application/json, text/plain;q=0.9, */*;q=0.5' },
    });
    if (!res.ok) return { ok: false, error: `Сервер ответил ${res.status}` };
    if (res.url && !res.url.startsWith('https:')) return { ok: false, error: 'Сервер перенаправил на небезопасный адрес' };
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes) return { ok: false, error: 'Файл слишком большой' };
    if (!res.body) {
      const text = await res.text();
      if (text.length > maxBytes) return { ok: false, error: 'Файл слишком большой' };
      return { ok: true, text };
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          return { ok: false, error: 'Файл слишком большой' };
        }
        chunks.push(value);
      }
    }
    const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    return { ok: true, text: buf.toString('utf-8') };
  } catch (e: any) {
    return { ok: false, error: e?.name === 'AbortError' ? 'Таймаут загрузки (15 с)' : String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

/** Установка плагина из текста plugin.json: валидация → staging-папка → обычная установка → чистка. */
async function installPluginFromManifestText(text: string, expectedId?: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
  try {
    if (!text || text.length > 512 * 1024) return { ok: false, error: 'Манифест отсутствует или слишком большой' };
    let manifest: any;
    try {
      manifest = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Ответ сервера — невалидный JSON' };
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { ok: false, error: 'Манифест должен быть JSON-объектом' };
    const id = String(manifest.id || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) || id.includes('..')) return { ok: false, error: `Некорректный id плагина в манифесте: "${id}"` };
    if (expectedId && id !== expectedId) return { ok: false, error: `Манифест не соответствует каталогу: ожидался "${expectedId}", пришёл "${id}"` };
    const destRoot = getUserPluginsDir();
    const stagingRoot = path.join(destRoot, '.staging');
    const staging = path.join(stagingRoot, `${id}-${Date.now()}`);
    if (!path.resolve(staging).startsWith(path.resolve(stagingRoot) + path.sep)) return { ok: false, error: 'Недопустимый путь установки' };
    fs.mkdirSync(staging, { recursive: true });
    try {
      fs.writeFileSync(path.join(staging, 'plugin.json'), text, 'utf-8');
      return await installPluginFromFolder(staging, allowReplace);
    } finally {
      try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
      try { fs.rmdirSync(stagingRoot); } catch {}
    }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

async function installPluginFromManifestUrl(urlStr: string, expectedId?: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
  const fetched = await fetchTextCapped(urlStr);
  if (!fetched.ok) return { ok: false, error: fetched.error || 'Не удалось скачать манифест' };
  return installPluginFromManifestText(fetched.text || '', expectedId, allowReplace);
}

/** Встроенный пример из plugins-examples внутри приложения (работает и в собранной версии). */
async function installBundledExample(nameRaw: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
  const name = String(nameRaw || '').trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return { ok: false, error: 'Некорректное имя примера плагина' };
  const folderCandidates = [
    path.join(app.getAppPath(), 'plugins-examples', name),
    path.join(process.cwd(), 'plugins-examples', name),
    path.join(__dirname, '..', '..', 'plugins-examples', name),
  ];
  for (const dir of folderCandidates) {
    try {
      if (!fs.existsSync(dir)) continue;
      const manifestPath = path.join(dir, 'plugin.json');
      if (fs.existsSync(manifestPath)) {
        const text = fs.readFileSync(manifestPath, 'utf-8');
        return installPluginFromManifestText(text, name, allowReplace);
      }
      if (findCodeEntry(dir)) {
        return installPluginFromFolder(dir, allowReplace);
      }
    } catch {}
  }
  return { ok: false, error: `Пример плагина "${name}" не найден в приложении` };
}

// ---------- Работа с файлами открытого проекта ----------
let currentProjectRoot: string | null = null;
const PROJECT_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-electron', 'release', '.nexus-build']);
const PROJECT_TREE_EXTS = new Set(['.cpp', '.hpp', '.h', '.c', '.cs', '.csproj', '.sln', '.py', '.md', '.txt', '.json', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.html', '.css', '.sh', '.rs', '.go', '.java']);

interface ProjectEntry { path: string; name: string; isDir: boolean; }

function resolveInsideRoot(root: string, rel: string): string {
  const resolvedRoot = path.resolve(root);
  const clean = String(rel || '').replace(/^\.\//, '');
  const resolved = path.resolve(resolvedRoot, clean);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error('Путь выходит за пределы папки проекта');
  }
  return resolved;
}

function scanProjectTree(root: string): ProjectEntry[] {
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

function runChildProcess(cmd: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number }): Promise<RunResult> {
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

async function runProjectFile(rel: string, input: string): Promise<{ ok: boolean; output: string; error?: string }> {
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

function writeSourceToBuild(root: string, rel: string, content: string): string {
  const cleanAbs = resolveInsideRoot(root, rel);
  const cleanRel = path.relative(root, cleanAbs);
  const target = resolveInsideRoot(root, `.nexus-build/src/${cleanRel.split(path.sep).join('/')}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf-8');
  return target;
}

async function compileSourceFile(rel: string, content: string): Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }> {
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

async function compileFilesSource(files: { path: string; content: string }[], primaryRel: string): Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }> {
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

async function runSourceFile(rel: string, content: string, input: string): Promise<{ ok: boolean; output: string; error?: string }> {
  if (!currentProjectRoot) return { ok: false, output: '', error: 'Сначала открой папку проекта' };
  try {
    const abs = writeSourceToBuild(currentProjectRoot, rel, content);
    const relInBuild = path.relative(currentProjectRoot, abs).split(path.sep).join('/');
    return runProjectFile(relInBuild, input);
  } catch (e: any) {
    return { ok: false, output: '', error: String(e?.message || e) };
  }
}

async function runProjectTests(): Promise<{ ran: boolean; ok: boolean; command?: string; output: string; error?: string }> {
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

async function gitRun(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  if (!currentProjectRoot) return { code: -1, stdout: '', stderr: 'Папка проекта не открыта' };
  return runChildProcess('git', ['-C', currentProjectRoot, ...args], { cwd: currentProjectRoot, timeoutMs: 60000 });
}

async function gitStatusEntries(): Promise<{ isRepo: boolean; entries: { path: string; code: string }[] }> {
  if (!currentProjectRoot) return { isRepo: false, entries: [] };
  const r = await gitRun(['status', '--porcelain']);
  if (r.code !== 0) return { isRepo: false, entries: [] };
  const entries = r.stdout.split(/\r?\n/).filter(Boolean).map((line) => ({
    code: line.slice(0, 2).trim() || '??',
    path: line.slice(3).trim().replace(/^"|"$/g, ''),
  }));
  return { isRepo: true, entries };
}

function searchProjectFiles(query: string): { path: string; line: number; text: string }[] {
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
type UpdateStatus = 'idle' | 'dev' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';

interface UpdateState {
  status: UpdateStatus;
  channel: 'packaged' | 'dev';
  currentVersion: string;
  latestVersion: string | null;
  progress: number;
  message: string;
}

const STARTUP_VERSION = app.getVersion();

let updateState: UpdateState = {
  status: isDev ? 'dev' : 'idle',
  channel: isDev ? 'dev' : 'packaged',
  currentVersion: STARTUP_VERSION,
  latestVersion: null,
  progress: 0,
  message: '',
};

function parseSimpleVersion(v: string): [number, number, number] | null {
  const m = String(v || '').replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function isVersionNewer(candidate: string, current: string): boolean {
  const a = parseSimpleVersion(candidate);
  const b = parseSimpleVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function readDiskVersion(): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf-8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

// Обновление — только вручную по кнопке: этот флаг выставляется исключительно
// обработчиками update:check/download/runDevScript (нажатие пользователя).
// Никаких проверок/скачиваний/установок при запуске приложения не происходит.
let updateManuallyRequested = false;

function setUpdateState(patch: Partial<UpdateState>) {
  updateState = { ...updateState, currentVersion: app.isPackaged ? app.getVersion() : STARTUP_VERSION, ...patch };
  for (const win of BrowserWindow.getAllWindows()) {
    try { win.webContents.send('update:state', updateState); } catch {}
  }
}

const UPDATE_FEED_NOT_CONFIGURED = 'Источник обновлений не настроен (нет app-update.yml): нужны GitHub-релизы. В dev-версии обновление работает.';

function friendlyUpdateError(raw: string): string {
  if (/app-update\.yml|ENOENT.*app-update/i.test(raw)) return UPDATE_FEED_NOT_CONFIGURED;
  if (/latest\.yml|HttpError:\s*404|status code:\s*404/i.test(raw)) {
    return 'В последнем релизе на GitHub нет файла обновления (latest.yml): последний релиз — не десктопный. Десктопное обновление временно недоступно.';
  }
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|network|fetch failed|socket/i.test(raw)) {
    return 'Нет соединения с GitHub для проверки обновлений. Проверь интернет и нажми ↻ ещё раз.';
  }
  // Стек-трейсы и километровые сообщения в UI не показываем — только первая строка, коротко.
  const firstLine = String(raw || '').split(/\r?\n/)[0].trim();
  return firstLine.length > 220 ? firstLine.slice(0, 220) + '…' : firstLine || 'Неизвестная ошибка обновления.';
}

function initAutoUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking', message: 'Проверяем обновления...' }));
  autoUpdater.on('update-available', (info: any) => {
    if (!updateManuallyRequested) return;
    setUpdateState({ status: 'available', latestVersion: String(info?.version || ''), progress: 0, message: `Доступна версия ${info?.version || ''}` });
  });
  autoUpdater.on('update-not-available', () => setUpdateState({ status: 'not-available', message: 'Установлена последняя версия' }));
  autoUpdater.on('download-progress', (p: any) => {
    setUpdateState({ status: 'downloading', progress: Math.round(Number(p?.percent || 0)) });
  });
  autoUpdater.on('update-downloaded', () => setUpdateState({ status: 'downloaded', progress: 100, message: 'Обновление загружено' }));
  autoUpdater.on('error', (err: any) => {
    setUpdateState({ status: 'error', message: friendlyUpdateError(String(err?.message || err)) });
  });
  // Автоматической проверки при запуске НЕТ: обновление только по кнопке пользователя.
}

async function runDevUpdateScript(): Promise<boolean> {
  if (app.isPackaged) return false;
  try {
    const scriptPath = path.join(app.getAppPath(), 'scripts', 'update-dev.ps1');
    if (!fs.existsSync(scriptPath)) return false;
    // Запуск через WMI: процесс не умирает вместе с приложением при его закрытии.
    const cmdLine = `powershell.exe -NoExit -ExecutionPolicy Bypass -File "${scriptPath}"`;
    const psCmd = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmdLine.replace(/'/g, "''")}' }; if ($r.ReturnValue -eq 0) { exit 0 } else { exit 1 }`;
    const ok = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (v: boolean) => { if (!settled) { settled = true; resolve(v); } };
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psCmd], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const timer = setTimeout(() => { killProcessTree(child); done(false); }, 20000);
      child.on('error', () => { clearTimeout(timer); done(false); });
      child.on('close', (code) => { clearTimeout(timer); done(code === 0); });
    });
    if (ok) {
      setTimeout(() => app.quit(), 800);
    }
    return ok;
  } catch {
    return false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0f1115',
    title: 'Onix',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Запуск сразу на весь экран: окно развёрнуто при старте; F11 — настоящий fullscreen без рамок.
  win.maximize();
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });

  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(__dirname, '../../dist/renderer/index.html'));
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });

  // Навигация главного окна — только сам интерфейс (file:// в проде, localhost:5173 в dev);
  // всё остальное уходит во внешний браузер, а не заменяет интерфейс внутри окна.
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url)) {
      event.preventDefault();
      openExternalSafe(url);
    }
  });

  // Разрешения сессии не одобряются молча: только голосовой ввод (media) из главного фрейма интерфейса.
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const trusted = isTrustedAppUrl(details.requestingUrl || '');
    const isMainFrame = !details.isMainFrame || details.requestingUrl === undefined;
    callback(trusted && isMainFrame && permission === 'media');
  });
  win.webContents.session.setPermissionCheckHandler((_wc, permission, requestingUrl) => {
    return isTrustedAppUrl(requestingUrl || '') && permission === 'media';
  });
}

// IPC доступен только главному фрейму интерфейса: чужие фреймы (например, HTML-превью в iframe)
// дёргать store/fs/update не смогут.
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url || '';
  return isTrustedAppUrl(url);
}

function handleTrusted(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => any) {
  ipcMain.handle(channel, (event, ...args: any[]) => {
    if (!isTrustedSender(event)) throw new Error(`IPC ${channel}: недоверенный отправитель`);
    return listener(event, ...args);
  });
}

app.whenReady().then(() => {
  handleTrusted('store:get', (_e, key: string) => {
    const cleanKey = String(key || '').trim();
    if (!cleanKey || cleanKey.length > 100 || cleanKey === '__proto__' || cleanKey === 'constructor' || cleanKey === 'prototype') return null;
    const store = readStore();
    return store[cleanKey] ?? null;
  });
  handleTrusted('store:set', (_e, key: string, value: unknown) => {
    const cleanKey = String(key || '').trim();
    if (!cleanKey || cleanKey.length > 100 || cleanKey === '__proto__' || cleanKey === 'constructor' || cleanKey === 'prototype') return false;
    let serialized = '';
    try { serialized = JSON.stringify(value ?? null); } catch { return false; }
    if (serialized.length > 32 * 1024 * 1024) return false;
    const store = readStore();
    store[cleanKey] = value;
    writeStore(store);
    return true;
  });
  handleTrusted('store:getAll', () => readStore());
  handleTrusted('app:version', () => app.getVersion());

  handleTrusted('plugins:discover', async (_e, roots?: string[]) => {
    const useRoots = Array.isArray(roots) && roots.length ? roots : defaultDiscoverRoots();
    const results: FoundPlugin[] = [];
    const state = { visited: 0 };
    for (const root of useRoots) {
      if (!root || !fs.existsSync(root)) continue;
      await scanForPlugins(path.resolve(root), 3, results, state);
    }
    // дедуп по пути
    const seen = new Set<string>();
    return results.filter((r) => {
      const key = path.resolve(r.path).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
  handleTrusted('plugins:listInstalled', () => listInstalledPluginsRaw());
  handleTrusted('plugins:load', async (_e, srcPath: string) => {
    try {
      const root = path.resolve(getUserPluginsDir());
      const target = path.resolve(String(srcPath || ''));
      if (target !== root && !target.startsWith(root + path.sep)) return { ok: false, error: 'Разрешено загружать только установленные плагины' };
      const loaded = await resolveFolderPlugin(target, true);
      if (!loaded) return { ok: false, error: 'Плагин не найден' };
      return { ok: !loaded.error, path: target, manifest: loaded.manifest, error: loaded.error };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  handleTrusted('plugins:runChatMessageHooks', (_e, ids: string[], text: string) => runChatMessageHooks(Array.isArray(ids) ? ids : [], String(text || '')));
  handleTrusted('plugins:install', (_e, srcPath: string) => installPluginFromFolder(srcPath));
  handleTrusted('plugins:pickFolder', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });
  handleTrusted('plugins:openUserFolder', async () => {
    const dir = getUserPluginsDir();
    fs.mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return !err;
  });
  handleTrusted('plugins:remove', (_e, id: string) => {
    try {
      const clean = String(id || '').trim();
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(clean) || clean.includes('..')) return { ok: false, error: 'Некорректный id плагина' };
      const dest = path.join(getUserPluginsDir(), clean);
      if (!path.resolve(dest).startsWith(path.resolve(getUserPluginsDir()) + path.sep)) return { ok: false, error: 'Недопустимый путь' };
      if (!fs.existsSync(dest)) return { ok: false, error: 'Плагин не установлен' };
      try { unloadCodePlugin(clean); } catch {}
      fs.rmSync(dest, { recursive: true, force: true });
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  handleTrusted('plugins:updateFrom', (_e, srcPath: string) => installPluginFromFolder(srcPath, true));
  handleTrusted('plugins:installFromManifestUrl', (_e, url: string, expectedId?: string, allowReplace?: boolean) =>
    installPluginFromManifestUrl(url, expectedId, !!allowReplace),
  );
  handleTrusted('plugins:installBundledExample', (_e, name: string, allowReplace?: boolean) => installBundledExample(name, !!allowReplace));
  handleTrusted('plugins:fetchCatalogIndex', async (_e, url: string) => {
    const fetched = await fetchTextCapped(url);
    if (!fetched.ok) return { ok: false, error: fetched.error || 'Не удалось загрузить индекс каталога' };
    try {
      const parsed = JSON.parse(fetched.text || '');
      const rawEntries = Array.isArray(parsed) ? parsed : Array.isArray((parsed as any)?.plugins) ? (parsed as any).plugins : null;
      if (!rawEntries) return { ok: false, error: 'Индекс должен быть массивом записей или объектом с полем plugins' };
      return { ok: true, entries: rawEntries.slice(0, 500) };
    } catch {
      return { ok: false, error: 'Индекс каталога — невалидный JSON' };
    }
  });
  handleTrusted('plugins:openExternal', async (_e, url: string) => {
    try {
      const u = new URL(String(url || ''));
      if (u.protocol !== 'https:') return false;
      await shell.openExternal(u.toString());
      return true;
    } catch {
      return false;
    }
  });

  handleTrusted('fs:pickProject', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (res.canceled || !res.filePaths.length) return null;
    currentProjectRoot = path.resolve(res.filePaths[0]);
    return { root: currentProjectRoot, files: scanProjectTree(currentProjectRoot) };
  });
  handleTrusted('fs:listProject', () => {
    if (!currentProjectRoot) return null;
    return { root: currentProjectRoot, files: scanProjectTree(currentProjectRoot) };
  });
  handleTrusted('fs:readFile', (_e, rel: string) => {
    try {
      if (!currentProjectRoot) throw new Error('Папка проекта не открыта');
      const abs = resolveInsideRoot(currentProjectRoot, rel);
      const st = fs.statSync(abs);
      if (!st.isFile()) throw new Error('Это не файл');
      if (st.size > 512 * 1024) throw new Error('Файл слишком большой (>512 КБ)');
      return { ok: true, path: rel, content: fs.readFileSync(abs, 'utf-8') };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  handleTrusted('fs:writeFile', (_e, rel: string, content: string, opts?: { backup?: boolean }) => {
    try {
      if (!currentProjectRoot) throw new Error('Папка проекта не открыта');
      if (typeof content !== 'string' || content.length > 1024 * 1024) throw new Error('Содержимое слишком большое');
      const ext = path.extname(String(rel)).toLowerCase();
      if (['.exe', '.dll', '.bat', '.cmd'].includes(ext)) throw new Error('Запись исполняемых файлов запрещена');
      const abs = resolveInsideRoot(currentProjectRoot, rel);
      let backupPath: string | undefined;
      if (opts?.backup && fs.existsSync(abs)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupRel = `.nexus-backup/${stamp}/${String(rel).replace(/\\/g, '/')}`;
        const backupAbs = resolveInsideRoot(currentProjectRoot, backupRel);
        fs.mkdirSync(path.dirname(backupAbs), { recursive: true });
        fs.copyFileSync(abs, backupAbs);
        backupPath = backupRel;
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const tmp = path.join(path.dirname(abs), `.nexus-tmp-${process.pid}-${Date.now()}`);
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, abs);
      return { ok: true, path: rel, backupPath };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  handleTrusted('fs:runFile', (_e, rel: string, input: string) => runProjectFile(rel, String(input || '')));
  handleTrusted('fs:compileSource', (_e, rel: string, content: string) => compileSourceFile(rel, String(content || '')));
  handleTrusted('fs:compileFiles', (_e, files: { path: string; content: string }[], primaryRel: string) =>
    compileFilesSource(Array.isArray(files) ? files : [], String(primaryRel || '')));
  handleTrusted('fs:runSource', (_e, rel: string, content: string, input: string) => runSourceFile(rel, String(content || ''), String(input || '')));
  handleTrusted('fs:runTests', () => runProjectTests());
  handleTrusted('fs:gitStatus', () => gitStatusEntries());
  handleTrusted('fs:gitBranch', async () => {
    const r = await gitRun(['rev-parse', '--abbrev-ref', 'HEAD']);
    return { branch: r.code === 0 ? r.stdout.trim() || null : null };
  });
  handleTrusted('fs:gitDiff', async (_e, rel?: string) => {
    const args = ['diff', '--no-color'];
    if (rel) args.push('--', String(rel));
    const r = await gitRun(args);
    const staged = rel ? null : await gitRun(['diff', '--cached', '--no-color']);
    const output = [r.stdout, staged?.stdout || ''].filter(Boolean).join('\n').slice(0, 60000);
    return { ok: r.code === 0, output, error: r.code !== 0 ? (r.stderr || 'git diff не выполнен ИЛИ не git-репозиторий') : undefined };
  });
  handleTrusted('fs:gitCommit', async (_e, message: string) => {
    const msg = String(message || '').trim();
    if (!msg) return { ok: false, output: '', error: 'Пустое сообщение коммита' };
    const add = await gitRun(['add', '-A']);
    if (add.code !== 0) return { ok: false, output: add.stderr, error: 'git add не выполнен' };
    const commit = await gitRun(['commit', '-m', msg]);
    return { ok: commit.code === 0, output: (commit.stdout + (commit.stderr ? '\n' + commit.stderr : '')).trim(), error: commit.code !== 0 ? undefined : undefined };
  });
  handleTrusted('fs:searchProject', (_e, query: string) => {
    try { return { ok: true, results: searchProjectFiles(String(query || '')) }; }
    catch (e: any) { return { ok: false, results: [], error: String(e?.message || e) }; }
  });
  handleTrusted('fs:rollback', (_e, rel: string, backupRel: string) => {
    try {
      if (!currentProjectRoot) throw new Error('Папка проекта не открыта');
      const dest = resolveInsideRoot(currentProjectRoot, rel);
      const src = resolveInsideRoot(currentProjectRoot, backupRel);
      if (!fs.existsSync(src)) throw new Error('Резервная копия не найдена');
      const content = fs.readFileSync(src, 'utf-8');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = path.join(path.dirname(dest), `.nexus-tmp-${process.pid}-${Date.now()}`);
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, dest);
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  handleTrusted('update:check', async (_e, opts?: { allowPrerelease?: boolean }) => {
    updateManuallyRequested = true;
    if (!app.isPackaged) {
      // Dev: обновление доступно, только если версия на диске новее запущенной.
      // Бета-версии (суффикс -beta.N) показываем, только если включён плагин Beta.
      const diskVersion = readDiskVersion();
      const diskIsBeta = !!diskVersion && /-beta\./i.test(diskVersion);
      if (diskVersion && isVersionNewer(diskVersion, STARTUP_VERSION) && (!diskIsBeta || opts?.allowPrerelease)) {
        setUpdateState({ status: 'available', channel: 'dev', currentVersion: STARTUP_VERSION, latestVersion: diskVersion, progress: 0, message: `На диске версия ${diskVersion}, запущена ${STARTUP_VERSION}` });
      } else {
        setUpdateState({ status: 'not-available', channel: 'dev', currentVersion: STARTUP_VERSION, latestVersion: null, progress: 0, message: 'Обновлений нет' });
      }
      return updateState;
    }
    // Без app-update.yml electron-updater падает с сырым ENOENT — проверяем заранее и объясняем по-человечески.
    try {
      if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) {
        setUpdateState({ status: 'error', channel: 'packaged', message: UPDATE_FEED_NOT_CONFIGURED });
        return updateState;
      }
    } catch {}
    setUpdateState({ status: 'checking', channel: 'packaged', message: 'Проверяем обновления...' });
    try {
      autoUpdater.allowPrerelease = !!opts?.allowPrerelease;
      await autoUpdater.checkForUpdates();
    } catch (e: any) {
      setUpdateState({ status: 'error', message: friendlyUpdateError(String(e?.message || e)) });
    }
    return updateState;
  });
  handleTrusted('update:download', async () => {
    updateManuallyRequested = true;
    if (!app.isPackaged) return updateState;
    setUpdateState({ status: 'downloading', progress: 0 });
    try {
      await autoUpdater.downloadUpdate();
    } catch (e: any) {
      setUpdateState({ status: 'error', message: String(e?.message || e) });
    }
    return updateState;
  });
  handleTrusted('update:install', () => {
    if (!app.isPackaged) return false;
    try { autoUpdater.quitAndInstall(); return true; } catch { return false; }
  });
  handleTrusted('update:runDevScript', () => { updateManuallyRequested = true; return runDevUpdateScript(); });
  handleTrusted('update:getState', () => updateState);

  // Телефон: сервер работает только когда включён плагин phone-link (см. setEnabled из рендера).
  const broadcastPhoneChanged = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      try { win.webContents.send('phone:changed'); } catch {}
    }
  };
  initPhoneServer({
    userDataDir: app.getPath('userData'),
    getState: () => (readStore() as any).state || {},
    setState: (state: any) => {
      const all = readStore() as any;
      all.state = state;
      writeStore(all);
    },
    broadcastChanged: broadcastPhoneChanged,
  });
  handleTrusted('phone:getStatus', () => getPhoneStatus());
  handleTrusted('phone:setEnabled', (_e, enabled: boolean) => setPhoneEnabled(!!enabled));
  handleTrusted('phone:setInterval', (_e, hours: number) => setPhoneInterval(Number(hours)));
  handleTrusted('phone:rotateCode', () => rotatePhoneCodeNow());
  handleTrusted('phone:revokeDevice', (_e, id: string) => revokePhoneDevice(String(id || '')));
  handleTrusted('phone:revokeAll', () => revokeAllPhoneDevices());

  initAutoUpdater();



  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  try { stopPhoneServer(); } catch {}
});
