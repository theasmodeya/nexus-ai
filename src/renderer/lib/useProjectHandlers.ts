import { useRef, type Dispatch, type SetStateAction } from 'react';
import type { AppSettings, ChatSession, ProjectFileEntry, ProviderConfig } from '../types';
import { providerHasKey, sendChat } from './providers';
import { createSession, uid } from './defaults';
import { downloadTextFile, mergeSettings } from './appStorage';

export interface ProjectHandlersCtx {
  settings: AppSettings;
  setSettings: Dispatch<SetStateAction<AppSettings>>;
  sessions: ChatSession[];
  setSessions: Dispatch<SetStateAction<ChatSession[]>>;
  setActiveSessionId: Dispatch<SetStateAction<string | null>>;
  appVersion: string;
  setGitEntries: Dispatch<SetStateAction<{ path: string; code: string }[]>>;
  setGitIsRepo: Dispatch<SetStateAction<boolean>>;
  gitDraft: string;
  setGitDraft: Dispatch<SetStateAction<string>>;
  gitBranch: string | null;
  setGitBranch: Dispatch<SetStateAction<string | null>>;
  selectedFileName: string;
  setSelectedFileName: Dispatch<SetStateAction<string>>;
  openFiles: { name: string; content: string; lang: string; diskPath?: string }[];
  setOpenFiles: Dispatch<SetStateAction<{ name: string; content: string; lang: string; diskPath?: string }[]>>;
  projectRoot: string | null;
  setProjectRoot: Dispatch<SetStateAction<string | null>>;
  setProjectFiles: Dispatch<SetStateAction<ProjectFileEntry[]>>;
  pendingDiskWrite: { files: { relPath: string; content: string }[] } | null;
  setPendingDiskWrite: Dispatch<SetStateAction<{ files: { relPath: string; content: string }[] } | null>>;
  setDiskWriteBusy: Dispatch<SetStateAction<boolean>>;
  lastBackup: { rel: string; backupRel: string } | null;
  setLastBackup: Dispatch<SetStateAction<{ rel: string; backupRel: string } | null>>;
  setTerminalLines: Dispatch<SetStateAction<string[]>>;
  pushToast: (text: string, kind?: 'ok' | 'err' | 'info') => void;
  getActiveProvider: () => ProviderConfig;
}

export default function useProjectHandlers(ctx: ProjectHandlersCtx) {
  const { settings, setSettings, sessions, setSessions, setActiveSessionId, appVersion, setGitEntries, setGitIsRepo, gitDraft, setGitDraft, setGitBranch, selectedFileName, setSelectedFileName, openFiles, setOpenFiles, projectRoot, setProjectRoot, setProjectFiles, pendingDiskWrite, setPendingDiskWrite, setDiskWriteBusy, lastBackup, setLastBackup, setTerminalLines, pushToast, getActiveProvider } = ctx;
  function langForPath(p: string): string {
    const ext = p.split('.').pop()?.toLowerCase() || '';
    if (ext === 'cpp' || ext === 'hpp' || ext === 'h' || ext === 'c') return 'cpp';
    if (ext === 'cs') return 'csharp';
    if (ext === 'py') return 'python';
    if (ext === 'md') return 'markdown';
    if (ext === 'html' || ext === 'htm') return 'html';
    if (ext === 'js' || ext === 'mjs') return 'javascript';
    if (ext === 'ts' || ext === 'tsx') return 'typescript';
    if (ext === 'sh') return 'bash';
    if (ext === 'rs') return 'rust';
    if (ext === 'go') return 'go';
    if (ext === 'java') return 'java';
    return 'text';
  }
  
  async function refreshGitStatus() {
    try {
      const st = await window.nexus?.fs?.gitStatus();
      if (st) {
        setGitIsRepo(st.isRepo);
        setGitEntries(st.entries || []);
      }
    } catch {}
    try {
      const b = await window.nexus?.fs?.gitBranch();
      setGitBranch(b?.branch || null);
    } catch {}
  }
  
  async function handleGitFileDiff(rel: string) {
    try {
      const r = await window.nexus?.fs?.gitDiff(rel);
      const out = (r?.output || '').trim();
      setTerminalLines((prev) => [
        ...prev,
        `[git] diff ${rel}:`,
        ...(out ? out.split(/\r?\n/).slice(0, 120).map((l) => `[git] ${l}`) : ['[git] (изменений нет или не git-репозиторий)']),
      ]);
    } catch (e: any) {
      setTerminalLines((prev) => [...prev, `[error] git diff: ${String(e?.message || e)}`]);
    }
  }
  
  async function handleGitGenerateMessage() {
    try {
      const r = await window.nexus?.fs?.gitDiff();
      const diffText = (r?.output || '').trim();
      if (!diffText) {
        setTerminalLines((prev) => [...prev, '[git] Нет изменений для сообщения коммита.']);
        return;
      }
      const provider = getActiveProvider();
      if (!providerHasKey(provider)) {
        setTerminalLines((prev) => [...prev, '[git] Нет API-ключа активной модели — сообщение не сгенерировать.']);
        return;
      }
      const reply = await sendChat({
        provider,
        model: settings.activeChatModel.model,
        messages: [{ id: uid('m'), role: 'user', content: `Составь ОДНУ строку сообщения git-коммита по этому diff (без пояснений, без кавычек):\n\n${diffText.slice(0, 10000)}`, createdAt: Date.now() }],
        temperature: 0.3,
      });
      const msg = reply.trim().split(/\r?\n/).filter(Boolean)[0]?.replace(/^["']|["']$/g, '') || '';
      if (msg) {
        setGitDraft(msg);
        setTerminalLines((prev) => [...prev, `[git] Сообщение коммита: ${msg}`]);
      }
    } catch (e: any) {
      setTerminalLines((prev) => [...prev, `[error] Генерация сообщения коммита: ${String(e?.message || e)}`]);
    }
  }
  
  async function handleGitCommit() {
    const message = gitDraft.trim();
    if (!message) return;
    const r = await window.nexus?.fs?.gitCommit(message);
    if (r?.ok) {
      setTerminalLines((prev) => [...prev, `[git] ${r.output.split(/\r?\n/)[0] || 'Коммит выполнен.'}`]);
      pushToast('Git-коммит выполнен', 'ok');
      setGitDraft('');
      await refreshGitStatus();
    } else {
      setTerminalLines((prev) => [...prev, `[error] git commit: ${r?.error || r?.output || 'не удалось'}`]);
    }
  }
  
  async function handleSearchProject(query: string): Promise<{ path: string; line: number; text: string }[]> {
    try {
      const r = await window.nexus?.fs?.searchProject(query);
      return r?.results || [];
    } catch {
      return [];
    }
  }
  
  function handleExportBackup(includeKeys: boolean) {
    const clone: any = JSON.parse(JSON.stringify(settings));
    if (!includeKeys && Array.isArray(clone.providers)) {
      for (const p of clone.providers) p.apiKey = '';
    }
    const data = {
      app: 'Onix',
      version: appVersion,
      exportedAt: new Date().toISOString(),
      includeKeys,
      settings: clone,
      sessions,
    };
    downloadTextFile(`nexus-backup-${appVersion}.json`, JSON.stringify(data, null, 2), 'application/json');
    pushToast('Бэкап экспортирован в JSON', 'ok');
  }
  
    const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
    const MAX_BACKUP_SESSIONS = 500;
    const MAX_BACKUP_MESSAGES = 5000;
    const MAX_BACKUP_CONTENT = 200_000;
  
  async function handleImportBackup(file: File) {
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('файл бэкапа слишком большой (макс. 32 МБ)');
      const text = await file.text();
      if (text.length > MAX_BACKUP_BYTES) throw new Error('файл бэкапа слишком большой (макс. 32 МБ)');
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.sessions) || !data.settings) throw new Error('неверный формат бэкапа');
      if (data.sessions.length > MAX_BACKUP_SESSIONS) throw new Error(`слишком много сессий в бэкапе (макс. ${MAX_BACKUP_SESSIONS})`);
      const merged = mergeSettings(data.settings);
      merged.providers = merged.providers.map((p) => ({
        ...p,
        apiKey: p.apiKey || settings.providers.find((cp) => cp.id === p.id)?.apiKey || '',
      }));
      const existingIds = new Set(sessions.map((s) => s.id));
      const imported: ChatSession[] = (data.sessions as ChatSession[]).map((s) => ({
        ...s,
        id: s && typeof s.id === 'string' && s.id && !existingIds.has(s.id) ? s.id : uid('s'),
        messages: (Array.isArray(s?.messages) ? s.messages : [])
          .slice(0, MAX_BACKUP_MESSAGES)
          .map((m: any) => ({
            ...m,
            content: typeof m?.content === 'string' ? m.content.slice(0, MAX_BACKUP_CONTENT) : '',
          })),
      }));
      setSettings(merged);
      setSessions(imported.length ? imported : [createSession('chat', 'Новый чат')]);
      setActiveSessionId(imported[0]?.id || null);
      setTerminalLines((prev) => [...prev, `[backup] Импортировано сессий: ${imported.length}.`]);
      pushToast(`Бэкап импортирован: сессий ${imported.length}`, 'ok');
    } catch (e: any) {
      setTerminalLines((prev) => [...prev, `[error] Импорт бэкапа не удался: ${String(e?.message || e)}`]);
    }
  }
  
  async function handlePickProject(): Promise<string | null> {
    if (!window.nexus?.fs) {
      setTerminalLines((prev) => [...prev, '[project] Открытие папки доступно в desktop-версии Onix.']);
      return null;
    }
    const picked = await window.nexus.fs.pickProject();
    if (!picked) return null;
    setProjectRoot(picked.root);
    setProjectFiles(picked.files || []);
    setTerminalLines((prev) => [...prev, `[project] Открыта папка: ${picked.root} (${(picked.files || []).length} файлов)`]);
    return picked.root;
  }
  
  async function handleConfirmDiskWrite() {
    if (!pendingDiskWrite || !window.nexus?.fs) return;
    setDiskWriteBusy(true);
    try {
      let root = projectRoot;
      if (!root) {
        // Папка ещё не выбрана — предложим выбрать/создать её стандартным диалогом проводника.
        root = await handlePickProject();
        if (!root) return; // отмена выбора папки: окно подтверждения остаётся открытым
      }
      const written: string[] = [];
      let firstBackup: { rel: string; backupRel: string } | null = null;
      for (const file of pendingDiskWrite.files) {
        const w = await window.nexus.fs.writeFile(file.relPath, file.content, { backup: true });
        if (!w.ok) {
          setTerminalLines((prev) => [...prev, `[error] Не удалось записать ${file.relPath}: ${w.error || 'неизвестная ошибка'}`]);
          return;
        }
        written.push(file.relPath);
        if (w.backupPath && !firstBackup) firstBackup = { rel: file.relPath, backupRel: w.backupPath };
        setOpenFiles((prev) => prev.map((f) => (f.name === file.relPath ? { ...f, diskPath: file.relPath } : f)));
      }
      if (firstBackup) setLastBackup(firstBackup);
      setTerminalLines((prev) => [
        ...prev,
        ...written.map((rel) => `[write] Записано на диск: ${root}\\${rel}`),
        ...(firstBackup ? [`[backup] Предыдущая версия сохранена: ${firstBackup.backupRel} (кнопка «Откатить файл» под терминалом)`] : []),
        `[project] Обнови список файлов слева кнопкой «Папка», чтобы увидеть файлы в дереве.`,
      ]);
      pushToast(`Записано на диск: ${written.join(', ')}`, 'ok');
      setPendingDiskWrite(null);
    } finally {
      setDiskWriteBusy(false);
    }
  }
  
  function handleDeclineDiskWrite() {
    if (!pendingDiskWrite) return;
    const names = pendingDiskWrite.files.map((f) => f.relPath).join(', ');
    setTerminalLines((prev) => [...prev, `[write] Запись на диск отменена пользователем — ${names} остался только во внутренней вкладке.`]);
    setPendingDiskWrite(null);
  }
  
  async function handleRollbackFile() {
    if (!lastBackup || !window.nexus?.fs) return;
    const r = await window.nexus.fs.rollback(lastBackup.rel, lastBackup.backupRel);
    if (r.ok) {
      const readBack = await window.nexus.fs.readFile(lastBackup.rel);
      if (readBack.ok && readBack.content !== undefined) {
        const content = readBack.content;
        const rel = lastBackup.rel;
        setOpenFiles((prev) => prev.map((f) => (f.name === rel ? { ...f, content, diskPath: rel } : f)));
      }
      setTerminalLines((prev) => [...prev, `[rollback] Файл ${lastBackup.rel} откачен к предыдущей версии (${lastBackup.backupRel}).`]);
      setLastBackup(null);
    } else {
      setTerminalLines((prev) => [...prev, `[error] Откат не удался: ${r.error || 'неизвестная ошибка'}`]);
    }
  }
  
  async function handleOpenProjectFile(rel: string) {
    if (!window.nexus?.fs) return;
    const r = await window.nexus.fs.readFile(rel);
    if (!r.ok || r.content === undefined) {
      setTerminalLines((prev) => [...prev, `[error] Не удалось прочитать ${rel}: ${r.error || 'неизвестная ошибка'}`]);
      return;
    }
    const entry = { name: rel, content: r.content, lang: langForPath(rel), diskPath: rel };
    setOpenFiles((prev) => {
      const idx = prev.findIndex((f) => f.name === rel);
      if (idx >= 0) { const next = [...prev]; next[idx] = entry; return next; }
      return [...prev, entry];
    });
    setSelectedFileName(rel);
  }
  
  // Закрытие вкладки файла: файл на диске не удаляется, уходит только из редактора.
  // Закрыть можно и последнюю вкладку (main.cpp) — редактор покажет «Файл не выбран».
  function handleCloseFile(name: string) {
    const idx = openFiles.findIndex((f) => f.name === name);
    if (idx < 0) return;
    const next = openFiles.filter((f) => f.name !== name);
    setOpenFiles(next);
    if (selectedFileName === name) {
      const neighbor = next[Math.min(idx, next.length - 1)] || next[0];
      setSelectedFileName(neighbor ? neighbor.name : '');
    }
  }
  
  const editorWriteTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  
  function handleEditorChange(name: string, content: string) {
    setOpenFiles((prev) => prev.map((f) => (f.name === name ? { ...f, content } : f)));
    const file = openFiles.find((f) => f.name === name);
    const diskPath = file?.diskPath;
    if (!diskPath || !window.nexus?.fs) return;
    const existing = editorWriteTimers.current[diskPath];
    if (existing) clearTimeout(existing);
    editorWriteTimers.current[diskPath] = setTimeout(() => {
      void window.nexus?.fs?.writeFile(diskPath, content).then((r) => {
        if (r && !r.ok) setTerminalLines((prev) => [...prev, `[error] Не удалось сохранить ${diskPath}: ${r.error || ''}`]);
      });
    }, 600);
  }
  
  async function handleRunFile(stdinText: string) {
    const f = openFiles.find((x) => x.name === selectedFileName) || openFiles[0];
    if (!f) return;
    if (!projectRoot || !window.nexus?.fs) {
      setTerminalLines((prev) => [...prev, '[run] Сначала открой папку проекта (кнопка «Папка» слева), затем запускай файл.']);
      return;
    }
    if (!f.diskPath) {
      setTerminalLines((prev) => [...prev, '[run] Этот файл ещё не записан на диск. Подтверди запись в окне после генерации или открой реальный файл из папки проекта слева — тогда запуск станет доступен.']);
      return;
    }
    const rel = f.diskPath;
    // Перед запуском дозаписываем текущее содержимое редактора на диск,
    // чтобы запускалась именно та версия, которую ты видишь.
    try { await window.nexus.fs.writeFile(rel, f.content); } catch {}
    setTerminalLines((prev) => [...prev, `> run ${rel}`]);
    const r = await window.nexus.fs.runFile(rel, stdinText || '');
    const out = (r.output || '').trim();
    setTerminalLines((prev) => [
      ...prev,
      ...(out ? out.split(/\r?\n/).map((l) => `[out] ${l}`) : ['[out] (нет вывода)']),
      ...(r.error ? [`[error] ${r.error}`] : []),
      `[run] завершён (${r.ok ? 'успешно' : 'с ошибкой'})`,
    ]);
  }
  
  function exportActiveFile() {
    const f = openFiles.find((x) => x.name === selectedFileName) || openFiles[0];
    if (!f) return;
    const blob = new Blob([f.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.click();
    URL.revokeObjectURL(url);
    setTerminalLines((prev) => [...prev, `[export] Файл ${f.name} скачан.`]);
  }
  
  
  return { langForPath, refreshGitStatus, handleGitFileDiff, handleGitGenerateMessage, handleGitCommit, handleSearchProject, handleExportBackup, handleImportBackup, handlePickProject, handleConfirmDiskWrite, handleDeclineDiskWrite, handleRollbackFile, handleOpenProjectFile, handleCloseFile, handleEditorChange, handleRunFile, exportActiveFile };
}
