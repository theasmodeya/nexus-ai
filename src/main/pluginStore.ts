import { app } from 'electron';
import { findCodeEntry, loadCodePlugin, previewCodePlugin } from './opencodePlugins';
import path from 'path';
import fs from 'fs';

const PLUGIN_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-electron', 'build', 'release', '.vite', '__pycache__']);

export interface FoundPlugin {
  path: string;
  manifest: any;
  error?: string;
}

export function getUserPluginsDir(): string {
  return path.join(app.getPath('userData'), 'plugins');
}

export function readPluginFolder(dir: string): FoundPlugin {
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
export async function resolveFolderPlugin(target: string, executeCode = false): Promise<FoundPlugin | null> {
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

export async function scanForPlugins(root: string, maxDepth: number, results: FoundPlugin[], state: { visited: number }) {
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

export function defaultDiscoverRoots(): string[] {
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

export async function listInstalledPluginsRaw(): Promise<FoundPlugin[]> {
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

export async function installPluginFromFolder(srcPath: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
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

export async function fetchTextCapped(urlStr: string, maxBytes = 512 * 1024): Promise<{ ok: boolean; text?: string; error?: string }> {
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
export async function installPluginFromManifestText(text: string, expectedId?: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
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

export async function installPluginFromManifestUrl(urlStr: string, expectedId?: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
  const fetched = await fetchTextCapped(urlStr);
  if (!fetched.ok) return { ok: false, error: fetched.error || 'Не удалось скачать манифест' };
  return installPluginFromManifestText(fetched.text || '', expectedId, allowReplace);
}

/** Встроенный пример из plugins-examples внутри приложения (работает и в собранной версии). */
export async function installBundledExample(nameRaw: string, allowReplace = false): Promise<{ ok: boolean; path?: string; manifest?: any; error?: string }> {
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
