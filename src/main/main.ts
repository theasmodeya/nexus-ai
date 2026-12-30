import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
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
import { runChatMessageHooks, unloadCodePlugin } from './opencodePlugins';
import { isTrustedAppUrl } from './hardening';
import { openExternalSafe, killProcessTree, readStore, writeStore } from './store';
import { getUserPluginsDir, resolveFolderPlugin, scanForPlugins, defaultDiscoverRoots, listInstalledPluginsRaw, installPluginFromFolder, fetchTextCapped, installPluginFromManifestUrl, installBundledExample, FoundPlugin } from './pluginStore';
import { scanProjectTree, resolveInsideRoot, runProjectFile, compileSourceFile, compileFilesSource, runSourceFile, runProjectTests, gitStatusEntries, gitRun, searchProjectFiles, setCurrentProjectRoot, getCurrentProjectRoot } from './projectRunner';
import { ensureOnixProjectsRoot, openDefaultOnixProjectsRoot, pickProjectFolder } from './defaultProject';


const isDev = !app.isPackaged;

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

  handleTrusted('fs:openDefaultProject', async () => {
    try {
      const opened = openDefaultOnixProjectsRoot();
      return { root: opened.root, files: opened.files };
    } catch (e: any) {
      return { error: String(e?.message || e) };
    }
  });
  handleTrusted('fs:pickProject', async () => pickProjectFolder());
  handleTrusted('fs:listProject', () => {
    if (!getCurrentProjectRoot()) return null;
    return { root: getCurrentProjectRoot(), files: scanProjectTree(getCurrentProjectRoot()!) };
  });
  handleTrusted('fs:readFile', (_e, rel: string) => {
    try {
      if (!getCurrentProjectRoot()) throw new Error('Папка проекта не открыта');
      const abs = resolveInsideRoot(getCurrentProjectRoot()!, rel);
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
      if (!getCurrentProjectRoot()) throw new Error('Папка проекта не открыта');
      if (typeof content !== 'string' || content.length > 1024 * 1024) throw new Error('Содержимое слишком большое');
      const ext = path.extname(String(rel)).toLowerCase();
      if (['.exe', '.dll', '.bat', '.cmd'].includes(ext)) throw new Error('Запись исполняемых файлов запрещена');
      const abs = resolveInsideRoot(getCurrentProjectRoot()!, rel);
      let backupPath: string | undefined;
      if (opts?.backup && fs.existsSync(abs)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupRel = `.nexus-backup/${stamp}/${String(rel).replace(/\\/g, '/')}`;
        const backupAbs = resolveInsideRoot(getCurrentProjectRoot()!, backupRel);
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
      if (!getCurrentProjectRoot()) throw new Error('Папка проекта не открыта');
      const dest = resolveInsideRoot(getCurrentProjectRoot()!, rel);
      const src = resolveInsideRoot(getCurrentProjectRoot()!, backupRel);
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

  // Папка проектов Onix создаётся при запуске и выбрана по умолчанию:
  // новые приложения сразу попадают в «Документы/Проекты Onix/<название приложения>».
  try {
    const defaultRoot = ensureOnixProjectsRoot();
    if (!getCurrentProjectRoot()) setCurrentProjectRoot(defaultRoot);
  } catch {}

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
