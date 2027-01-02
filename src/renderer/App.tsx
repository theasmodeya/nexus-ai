import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppSettings,
  Attachment,
  ChatSession,
  ModelSelection,
  Mode,
  PipelineKind,
  PipelineRun,
  ProjectFileEntry,
  ProviderConfig,
  ReasoningEffort,
  ProviderId,
  UpdateStateInfo,
} from './types';
import { Bot, ChevronsLeft, ChevronsRight, Download, Hammer, Keyboard, Menu, MessageSquare, Paperclip, Pin, Puzzle, RefreshCw, Save, Search, Settings, Smartphone, Sparkles, X } from 'lucide-react';
import { getUpdateKind, isPrereleaseVersion, updateKindLabel } from './lib/version';
import { getChangelog } from './lib/changelog';
import { DEFAULT_SETTINGS, createSession, uid } from './lib/defaults';
import { collectMcpCommands, collectPluginCommands, collectSkillCommands, manifestToPluginDef, pluginHookEnabled } from './lib/plugins';
import { computeLineDiff } from './lib/diff';
import { providerHasKey } from './lib/providers';
import { saveLocal, persistState, hydrateState, mergeSettings, formatTime, type CompareResult } from './lib/appStorage';
import useProjectHandlers from './lib/useProjectHandlers';
import useSettingsHandlers from './lib/useSettingsHandlers';
import useChatHandlers from './lib/useChatHandlers';
import usePipelineHandlers from './lib/usePipelineHandlers';
import BlurText from './components/reactbits/BlurText';
import ClickSpark from './components/reactbits/ClickSpark';
import ShinyText from './components/reactbits/ShinyText';
import SplitText from './components/reactbits/SplitText';
import ChatView from './components/ChatView';
import AgentView from './components/AgentView';
// Вспомогательные страницы — ленивые чанки: не грузятся при старте чата.
const SettingsPage = React.lazy(() => import('./components/SettingsPage'));
const AgentsPage = React.lazy(() => import('./components/AgentsPage'));
const PluginsPage = React.lazy(() => import('./components/PluginsPage'));
const PhonePage = React.lazy(() => import('./components/PhonePage'));
import AsciiEyeLoader from './components/AsciiEyeLoader';
import NewYearDecor from './components/NewYearDecor';

type Page = 'main' | 'settings' | 'agents' | 'plugins' | 'phone';

const STAR_DONE_KEY = 'nexus-star-done-v1';
const STAR_SNOOZE_KEY = 'nexus-star-snooze-until-v1';
const STAR_URL = 'https://github.com/theasmodeya/nexus-ai';

export default function App() {
  const [mode, setMode] = useState<Mode>('chat');
  const [page, setPage] = useState<Page>('main');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [sessions, setSessions] = useState<ChatSession[]>(() => [createSession('chat', 'Новый чат')]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [appVersion, setAppVersion] = useState('0.1.3');
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [versionReady, setVersionReady] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [starPromptOpen, setStarPromptOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateStateInfo | null>(null);
  const [lastUpdateCheckAt, setLastUpdateCheckAt] = useState<number | null>(null);
  const [devLaunchFailed, setDevLaunchFailed] = useState(false);

  // chat state
  const [input, setInput] = useState('');
  // Черновик композера по сессиям: текст не «перетекает» между чатами при переключении.
  const chatDraftsRef = useRef<Record<string, string>>({});
  const inputLatestRef = useRef('');
  const prevChatSessionRef = useRef<string | null>(null);
  useEffect(() => { inputLatestRef.current = input; }, [input]);
  useEffect(() => {
    const prev = prevChatSessionRef.current;
    if (prev === activeSessionId) return;
    if (prev) chatDraftsRef.current[prev] = inputLatestRef.current;
    if (activeSessionId) setInput(chatDraftsRef.current[activeSessionId] || '');
    prevChatSessionRef.current = activeSessionId;
  }, [activeSessionId]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [agentChatGenerating, setAgentChatGenerating] = useState(false);
  const [chatAttachments, setChatAttachments] = useState<Attachment[]>([]);
  const [eyeReading, setEyeReading] = useState<{ until: number; durationMs: number } | null>(null);
  const [agentAttachments, setAgentAttachments] = useState<Attachment[]>([]);
  const [compareOn, setCompareOn] = useState(false);
  const [compareSecond, setCompareSecond] = useState<ModelSelection>(() => DEFAULT_SETTINGS.compareSecondModel || { provider: 'gemini', model: 'gemini-2.5-flash-lite' });
  const [compareResults, setCompareResults] = useState<CompareResult[]>([]);
  const [sessionSearch, setSessionSearch] = useState('');
  const [sessionsSearchOpen, setSessionsSearchOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteActiveIndex, setPaletteActiveIndex] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const dragCounterRef = useRef(0);
  const [diskOriginals, setDiskOriginals] = useState<Record<string, string | null>>({});
  const [diffRel, setDiffRel] = useState<string | null>(null);
  const [gitEntries, setGitEntries] = useState<{ path: string; code: string }[]>([]);
  const [gitIsRepo, setGitIsRepo] = useState(false);
  const [gitDraft, setGitDraft] = useState('');
  const [gitBranch, setGitBranch] = useState<string | null>(null);
  const [zenMode, setZenMode] = useState(false);
  const [toasts, setToasts] = useState<{ id: string; text: string; kind: 'ok' | 'err' | 'info' }[]>([]);

  function pushToast(text: string, kind: 'ok' | 'err' | 'info' = 'ok') {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4200);
  }
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const chatRunRef = useRef<{ runId: number; controller: AbortController; sessionId: string; asstId: string } | null>(null);
  const chatRunCounterRef = useRef(0);
  const pipelineAbortRef = useRef<AbortController | null>(null);

  // agent state
  const [agentInput, setAgentInput] = useState('');
  const [pipelineMode, setPipelineMode] = useState<PipelineKind>('build');
  const [agentBusy, setAgentBusy] = useState(false);
  const agentBusyRef = useRef(false);
  const agentChatBusyRef = useRef(false);
  const [pipelineRuns, setPipelineRuns] = useState<PipelineRun[]>([]);
  const [selectedFileName, setSelectedFileName] = useState<string>('main.cpp');
  const [openFiles, setOpenFiles] = useState<{ name: string; content: string; lang: string; diskPath?: string }[]>([
    { name: 'main.cpp', content: '// Здесь появится финальный код после работы агентов.\n// Переключись в режим "Агент / Код" и напиши задачу, например:\n// "Сделай калькулятор на C++"\n', lang: 'cpp' },
  ]);
  const [projectRoot, setProjectRoot] = useState<string | null>(null);
  const [projectFiles, setProjectFiles] = useState<ProjectFileEntry[]>([]);
  const [pendingDiskWrite, setPendingDiskWrite] = useState<{ files: { relPath: string; content: string }[] } | null>(null);
  // Diff для модалки записи считается один раз на пару (prev,next), а не на каждый рендер App.
  const pendingDiff = useMemo(() => {
    if (!pendingDiskWrite?.files?.length) return null;
    const rel = diffRel || pendingDiskWrite.files[0]?.relPath || '';
    const next = pendingDiskWrite.files.find((f) => f.relPath === rel)?.content || '';
    const prev = diskOriginals[rel] ?? null;
    if (prev === null) return { isNew: true as const, lines: computeLineDiff('', next), totalLines: next.split(/\r?\n/).length, changed: 0 };
    const lines = computeLineDiff(prev, next);
    return { isNew: false as const, lines, totalLines: 0, changed: lines.filter((l) => l.type !== 'same').length };
  }, [pendingDiskWrite, diffRel, diskOriginals]);
  const [diskWriteBusy, setDiskWriteBusy] = useState(false);
  const [lastBackup, setLastBackup] = useState<{ rel: string; backupRel: string } | null>(null);
  const [terminalLines, setTerminalLines] = useState<string[]>([
    '[nexus] Терминал готов. Здесь будет показан вывод после генерации кода.',
  ]);

  // settings ui
  const [testStatus, setTestStatus] = useState<Record<string, { ok?: boolean; msg?: string; loading?: boolean }>>({});
  const [modelsStatus, setModelsStatus] = useState<Record<string, { ok?: boolean; msg?: string; loading?: boolean }>>({});
  const [autoPicking, setAutoPicking] = useState<Record<string, boolean>>({});
  const [chatPicking, setChatPicking] = useState(false);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    (async () => {
      try {
        const v = await window.nexus?.app.version();
        if (v) setAppVersion(v);
      } catch {}
      setVersionReady(true);
      try {
        if ('Notification' in window && Notification.permission === 'default') {
          void Notification.requestPermission().catch(() => {});
        }
      } catch {}
      try {
        const s = await window.nexus?.update?.getState();
        if (s) setUpdateInfo(s);
      } catch {}
      try {
        unsubscribe = window.nexus?.update?.onState((s) => setUpdateInfo(s));
      } catch {}
      // Без автоматической проверки при запуске: обновление — только по кнопке ниже.
    })();
    return () => {
      try { unsubscribe?.(); } catch {}
    };
  }, []);

  // Окно «Что нового»: один раз при первом запуске версии, которой ещё не видели.
  useEffect(() => {
    if (hydrated && versionReady && getChangelog(appVersion) && settings.lastSeenVersion !== appVersion) {
      setWhatsNewOpen(true);
    }
  }, [hydrated, versionReady, appVersion, settings.lastSeenVersion]);

  function closeWhatsNew() {
    setSettings((prev) => ({ ...prev, lastSeenVersion: appVersion }));
    setWhatsNewOpen(false);
  }

  useEffect(() => {
    const t = setTimeout(() => setSplashMinDone(true), 4500);
    return () => clearTimeout(t);
  }, []);

  // Ctrl+K — командная палитра; ? — окно горячих клавиш (вне полей ввода).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        setPaletteQuery('');
        setPaletteActiveIndex(0);
        return;
      }
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (e.key === '?' && !typing) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setShortcutsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Оригиналы файлов с диска для diff-превью окна подтверждения записи.
  useEffect(() => {
    if (!pendingDiskWrite) {
      setDiskOriginals({});
      setDiffRel(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const map: Record<string, string | null> = {};
      for (const f of pendingDiskWrite.files) {
        if (projectRoot && window.nexus?.fs) {
          try {
            const r = await window.nexus.fs.readFile(f.relPath);
            map[f.relPath] = r.ok && r.content !== undefined ? r.content : null;
          } catch {
            map[f.relPath] = null;
          }
        } else {
          map[f.relPath] = null;
        }
      }
      if (!cancelled) {
        setDiskOriginals(map);
        setDiffRel(pendingDiskWrite.files[0]?.relPath || null);
      }
    })();
    return () => { cancelled = true; };
  }, [pendingDiskWrite, projectRoot]);

  // Git-статус при открытии папки проекта.
  useEffect(() => {
    if (!projectRoot) {
      setGitEntries([]);
      setGitIsRepo(false);
      return;
    }
    void refreshGitStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRoot]);

  useEffect(() => {
    (async () => {
      const saved = await hydrateState();
      if (saved) {
        setSettings(mergeSettings(saved.settings));
        if (saved.settings?.compareSecondModel) setCompareSecond(saved.settings.compareSecondModel);
        if (saved.sessions && saved.sessions.length) {
          // Пустой assistant = генерация прервалась (закрыли приложение посреди запроса):
          // помечаем её честно, чтобы не висели вечные «точки» вместо ответа.
          const cleaned = saved.sessions.map((s) => ({
            ...s,
            messages: s.messages.map((m) => (m.role === 'assistant' && !m.content.trim()
              ? { ...m, content: '⚠ Генерация была прервана (приложение закрыто во время запроса). Напиши сообщение ещё раз.' }
              : m)),
          }));
          setSessions(cleaned);
        }
        setActiveSessionId(saved.activeSessionId || (saved.sessions?.[0]?.id ?? null));
        if (!(saved as any).agentUi?.projectRoot) {
          void (async () => {
            try {
              const opened: any = await window.nexus?.fs?.openDefaultProject();
              if (opened?.root) {
                setProjectRoot(opened.root);
                if (Array.isArray(opened.files)) setProjectFiles(opened.files);
              }
            } catch {}
          })();
        }
        const ui: any = (saved as any).agentUi;
        if (ui) {
          if (ui.pipelineMode === 'plan') setPipelineMode('plan');
          else if (ui.pipelineMode === 'build' || ui.pipelineMode === 'chat') setPipelineMode('build');
          if (Array.isArray(ui.pipelineRuns)) setPipelineRuns(ui.pipelineRuns.slice(0, 20));
          if (Array.isArray(ui.openFiles)) setOpenFiles(ui.openFiles); // пустой массив уважаем: пользователь мог закрыть все вкладки
          if (typeof ui.selectedFileName === 'string') setSelectedFileName(ui.selectedFileName);
          if (Array.isArray(ui.terminalLines) && ui.terminalLines.length) setTerminalLines(ui.terminalLines.slice(-200));
          if (typeof ui.projectRoot === 'string') {
            setProjectRoot(ui.projectRoot);
            // main-процесс хранит текущую папку только в памяти — перечитаем список файлов, если получится
            void window.nexus?.fs?.listProject().then((r) => {
              if (r?.files) setProjectFiles(r.files);
            }).catch(() => {});
          }
          if (Array.isArray(ui.projectFiles)) setProjectFiles(ui.projectFiles);
          if (ui.lastBackup && typeof ui.lastBackup.rel === 'string' && typeof ui.lastBackup.backupRel === 'string') setLastBackup(ui.lastBackup);
        }
      } else {
        const s = createSession('chat', 'Новый чат');
        setSessions([s]);
        setActiveSessionId(s.id);
        void (async () => {
          try {
            const opened: any = await window.nexus?.fs?.openDefaultProject();
            if (opened?.root) {
              setProjectRoot(opened.root);
              if (Array.isArray(opened.files)) setProjectFiles(opened.files);
            }
          } catch {}
        })();
      }
      setHydrated(true);
    })();
  }, []);

  // Сначала восстанавливаем сохранённые настройки, затем перечитываем плагины с диска.
  // Это важно: discovery JS-плагинов теперь только preview и не исполняет найденный код.
  useEffect(() => {
    if (hydrated) void refreshInstalledPluginsFromDisk();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  const loadedCodePluginPathsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!hydrated || !window.nexus?.plugins?.load) return;
    const candidates = settings.plugins.filter((p) =>
      p.enabled && p.format === 'opencode-js' && !!p.path && !loadedCodePluginPathsRef.current.has(p.path),
    );
    for (const plugin of candidates) {
      const pluginPath = plugin.path!;
      loadedCodePluginPathsRef.current.add(pluginPath);
      void window.nexus.plugins.load(pluginPath).then((loaded) => {
        if (!loaded.ok || !loaded.manifest) {
          loadedCodePluginPathsRef.current.delete(pluginPath);
          pushToast(`Не удалось восстановить JS-плагин: ${loaded.error || 'неизвестная ошибка'}`, 'err');
          return;
        }
        const loadedDef = manifestToPluginDef({ path: pluginPath, manifest: loaded.manifest }, { source: 'user' });
        setSettings((prev) => ({
          ...prev,
          plugins: prev.plugins.map((p) => p.path === pluginPath ? { ...p, ...loadedDef, enabled: true, path: pluginPath } : p),
        }));
      }).catch((error) => {
        loadedCodePluginPathsRef.current.delete(pluginPath);
        pushToast(`Не удалось восстановить JS-плагин: ${String(error?.message || error)}`, 'err');
      });
    }
  }, [hydrated, settings.plugins]);

  useEffect(() => {
    if (!hydrated) return;
    // Дебаунс: во время стрима токены обновляют состояние десятки раз в секунду —
    // на диск пишем не чаще, чем раз в 700 мс после последнего изменения.
    const snapshot = {
      settings,
      sessions,
      activeSessionId,
      agentUi: {
        pipelineMode,
        pipelineRuns: pipelineRuns.slice(0, 20),
        openFiles,
        selectedFileName,
        terminalLines: terminalLines.slice(-200),
        projectRoot,
        projectFiles,
        lastBackup,
      },
    };
    const t = setTimeout(() => {
      void persistState(snapshot);
    }, 700);
    // При закрытии окна IPC-стор может не успеть записаться: синхронно пишем
    // хотя бы localStorage-копию (без открытых ключей), чтобы не терять последнее изменение.
    const flushNow = () => { try { saveLocal(snapshot); } catch {} };
    window.addEventListener('beforeunload', flushNow);
    return () => {
      clearTimeout(t);
      window.removeEventListener('beforeunload', flushNow);
    };
  }, [settings, sessions, activeSessionId, hydrated, pipelineMode, pipelineRuns, openFiles, selectedFileName, terminalLines, projectRoot, projectFiles, lastBackup]);

  // Телефон: сервер на компьютере работает только пока включён плагин phone-link.
  const phonePluginEnabled = !!settings.plugins.find((p) => p.id === 'phone-link')?.enabled;
  useEffect(() => {
    if (!hydrated) return;
    void window.nexus?.phone?.setEnabled(phonePluginEnabled).catch(() => {});
    if (!phonePluginEnabled && page === 'phone') setPage('main');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, phonePluginEnabled]);

  // Телефон написал в чат с телефона — перечитать состояние, чтобы чат обновился и на компьютере.
  useEffect(() => {
    if (!hydrated) return;
    const off = window.nexus?.phone?.onChanged(async () => {
      if (chatRunRef.current) return; // на компьютере идёт генерация — не перебиваем её стрим
      const fresh = await hydrateState();
      if (!fresh) return;
      // Настройки НЕ перезагружаем: на диске может ещё не быть последнего изменения
      // (persist с дебаунсом 700 мс) — откат настроек выключал тумблер плагина обратно сразу после клика.
      setSessions(fresh.sessions || []);
      if (fresh.activeSessionId && (fresh.sessions || []).some((s) => s.id === fresh.activeSessionId)) {
        setActiveSessionId(fresh.activeSessionId);
      }
    });
    return off;
  }, [hydrated]);

  // Всплывашка «Поставь 5 звёзд на GitHub»: один раз после запуска, не надоедает.
  useEffect(() => {
    if (!hydrated || !versionReady) return;
    let done = false;
    let snoozeUntil = 0;
    try {
      done = localStorage.getItem(STAR_DONE_KEY) === '1';
      snoozeUntil = Number(localStorage.getItem(STAR_SNOOZE_KEY) || 0);
    } catch {}
    if (done || Date.now() < snoozeUntil) return;
    const t = setTimeout(() => setStarPromptOpen(true), 12000);
    return () => clearTimeout(t);
  }, [hydrated, versionReady]);

  function closeStarPromptForever() {
    try { localStorage.setItem(STAR_DONE_KEY, '1'); } catch {}
    setStarPromptOpen(false);
  }
  function snoozeStarPrompt() {
    try { localStorage.setItem(STAR_SNOOZE_KEY, String(Date.now() + 14 * 24 * 3600_000)); } catch {}
    setStarPromptOpen(false);
  }

  const activeSession = useMemo(() => sessions.find((s) => s.id === activeSessionId) || sessions[0] || null, [sessions, activeSessionId]);

  useEffect(() => {
    if (!activeSession && sessions.length > 0) setActiveSessionId(sessions[0].id);
  }, [activeSession, sessions]);

  const visibleSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    const pinned = new Set(settings.pinnedSessionIds || []);
    return sessions
      .filter((s) => s.mode === mode)
      .filter((s) => !q || s.title.toLowerCase().includes(q) || s.messages.some((m) => m.content.toLowerCase().includes(q)))
      .sort((a, b) => {
        const pa = pinned.has(a.id) ? 1 : 0;
        const pb = pinned.has(b.id) ? 1 : 0;
        if (pb !== pa) return pb - pa;
        return b.updatedAt - a.updatedAt;
      });
  }, [sessions, mode, sessionSearch, settings.pinnedSessionIds]);

  // Активная вкладка чата сверху всегда видна в горизонтальной полосе
  useEffect(() => {
    if (!activeSessionId) return;
    document.getElementById(`top-session-tab-${activeSessionId}`)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeSessionId, mode]);

  function togglePinSession(id: string) {
    setSettings((prev) => {
      const cur = prev.pinnedSessionIds || [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
      return { ...prev, pinnedSessionIds: next };
    });
  }

  function saveSessionTitle(id: string) {
    const title = editingTitle.trim();
    if (title) updateSession(id, (s) => ({ ...s, title, updatedAt: Date.now() }));
    setEditingSessionId(null);
  }

  function sessionTotalTokens(s: ChatSession): number {
    return s.messages.reduce((acc, m) => acc + (m.usage?.totalTokens || 0), 0);
  }

  function notifyDone(title: string, body: string) {
    pushToast(`${title} — ${body}`, 'ok');
    try {
      if (!document.hidden) return;
      if (!('Notification' in window)) return;
      if (Notification.permission === 'default') {
        void Notification.requestPermission().catch(() => {});
        return;
      }
      if (Notification.permission === 'granted') {
        new Notification(title, { body });
      }
    } catch {}
  }

  function ensureSessionForMode(targetMode: Mode) {
    const existing = sessions.find((s) => s.mode === targetMode);
    if (existing) {
      setActiveSessionId(existing.id);
      return existing;
    }
    const s = createSession(targetMode);
    setSessions((prev) => [s, ...prev]);
    setActiveSessionId(s.id);
    return s;
  }

  function switchMode(next: Mode) {
    setMode(next);
    setPage('main');
    const current = sessions.find((s) => s.id === activeSessionId);
    if (!current || current.mode !== next) {
      ensureSessionForMode(next);
    }
  }

  function newSession() {
    const s = createSession(mode);
    setSessions((prev) => [s, ...prev]);
    setActiveSessionId(s.id);
    setPage('main');
  }

  function deleteSession(id: string) {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (activeSessionId === id) {
        const sameMode = next.find((s) => s.mode === mode);
        setActiveSessionId(sameMode?.id || next[0]?.id || null);
      }
      return next.length ? next : [createSession(mode)];
    });
  }

  function updateSession(id: string, updater: (s: ChatSession) => ChatSession) {
    setSessions((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  }

  function getActiveProvider(): ProviderConfig {
    return settings.providers.find((p) => p.id === settings.activeChatModel.provider) || settings.providers[0];
  }

  function setActiveModel(provider: ProviderId, model: string) {
    setSettings((prev) => ({ ...prev, activeChatModel: { provider, model } }));
  }

  const { updateProvider, handleTestProvider, handleLoadModels, updateAgent, handleAddAgent, handleAddAgents, handleAutoPickAgentsForTask, handleDeleteAgent, updateSettings, handleAutoPickAgent, handleAutoPickAll, togglePlugin, refreshInstalledPluginsFromDisk, handleAgentPreset, handleRemovePlugin, handleUpdatePlugin, handleInstallPlugins } = useSettingsHandlers({ settings, setSettings, setTestStatus, setModelsStatus, setAutoPicking, pushToast });
  const { langForPath, refreshGitStatus, handleGitFileDiff, handleGitGenerateMessage, handleGitCommit, handleSearchProject, handleExportBackup, handleImportBackup, handlePickProject, handleConfirmDiskWrite, handleDeclineDiskWrite, handleRollbackFile, handleOpenProjectFile, handleCloseFile, handleEditorChange, handleRunFile, exportActiveFile } = useProjectHandlers({ settings, setSettings, sessions, setSessions, setActiveSessionId, appVersion, setGitEntries, setGitIsRepo, gitDraft, setGitDraft, gitBranch, setGitBranch, selectedFileName, setSelectedFileName, openFiles, setOpenFiles, projectRoot, setProjectRoot, setProjectFiles, pendingDiskWrite, setPendingDiskWrite, setDiskWriteBusy, lastBackup, setLastBackup, setTerminalLines, pushToast, getActiveProvider });
  const { handleAutoPickChatModel, handleSendChat, handlePickBest, handleEditAndResend, handleRegenerate, stopGenerating, stopAgentChat } = useChatHandlers({ mode, setPage, settings, sessions, input, setInput, isGenerating, setIsGenerating, agentChatGenerating, setAgentChatGenerating, chatAttachments, setChatAttachments, setEyeReading, agentAttachments, setAgentAttachments, compareOn, setCompareOn, compareSecond, compareResults, setCompareResults, setChatPicking, chatRunRef, chatRunCounterRef, agentChatBusyRef, activeSession, pushToast, notifyDone, ensureSessionForMode, updateSession, getActiveProvider, setActiveModel, updateProvider, updateSettings });

  const { handleRunPipeline, handleImplementPlan, stopPipeline, handleFilesDropped, handleCheckUpdates, handleUpdatePillClick } = usePipelineHandlers({ mode, settings, activeSessionId, appVersion, updateInfo, setUpdateInfo, setLastUpdateCheckAt, setDevLaunchFailed, setInput, chatAttachments, setChatAttachments, agentAttachments, setAgentAttachments, agentInput, setAgentInput, pipelineMode, setPipelineMode, setAgentBusy, setPipelineRuns, setSelectedFileName, openFiles, setOpenFiles, projectRoot, projectFiles, setPendingDiskWrite, setTerminalLines, pipelineAbortRef, agentBusyRef, agentChatBusyRef, activeSession, pushToast, notifyDone, ensureSessionForMode, updateSession, handleSendChat, stopAgentChat, updateAgent, langForPath });



  const showSplash = !hydrated || !versionReady || !splashMinDone;
  const effectiveCollapsed = sidebarCollapsed || zenMode;

  const paletteItems: { id: string; label: string; hint: string; run: () => void }[] = [
    ...sessions.map((s) => ({
      id: 'session-' + s.id,
      label: s.title || 'Без названия',
      hint: 'сессия',
      run: () => { setMode(s.mode); setActiveSessionId(s.id); setPage('main'); },
    })),
    ...settings.providers.flatMap((p) => p.models.map((m) => ({
      id: `model-${p.id}-${m}`,
      label: `${p.name} — ${m}`,
      hint: 'модель чата',
      run: () => { setActiveModel(p.id, m); setMode('chat'); setPage('main'); },
    }))),
    { id: 'act-new-chat', label: 'Новый чат', hint: 'действие', run: () => { const s = createSession('chat'); setSessions((prev) => [s, ...prev]); setActiveSessionId(s.id); setMode('chat'); setPage('main'); } },
    { id: 'act-new-agent', label: 'Новая задача агента', hint: 'действие', run: () => { const s = createSession('agent'); setSessions((prev) => [s, ...prev]); setActiveSessionId(s.id); setMode('agent'); setPage('main'); } },
    { id: 'act-settings', label: 'Открыть настройки', hint: 'действие', run: () => setPage('settings') },
    { id: 'act-agents', label: 'Открыть агентов', hint: 'действие', run: () => setPage('agents') },
    { id: 'act-plugins', label: 'Открыть плагины', hint: 'действие', run: () => setPage('plugins') },
    { id: 'act-theme', label: 'Переключить тему (светлая/тёмная)', hint: 'действие', run: () => updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' }) },
    { id: 'act-whatsnew', label: 'Что нового в этой версии', hint: 'действие', run: () => setWhatsNewOpen(true) },
  ];
  const filteredPaletteItems = paletteItems.filter((it) => !paletteQuery.trim() || it.label.toLowerCase().includes(paletteQuery.trim().toLowerCase())).slice(0, 30);

  useEffect(() => {
    if (paletteActiveIndex > Math.max(0, filteredPaletteItems.length - 1)) setPaletteActiveIndex(0);
  }, [filteredPaletteItems.length, paletteActiveIndex]);

  useEffect(() => {
    if (!paletteOpen) return;
    document.querySelector('[data-palette-idx="' + paletteActiveIndex + '"]')?.scrollIntoView({ block: 'nearest' });
  }, [paletteActiveIndex, paletteOpen]);

  const activeFile = openFiles.find((f) => f.name === selectedFileName) || openFiles[0];
  const activeProvider = getActiveProvider();
  const noKey = !providerHasKey(activeProvider);

  // Ручное обновление по кнопке (без автоматической проверки при запуске).
  // Кнопка видна ТОЛЬКО когда обновление реально доступно; после установки
  // и перезапуска на новой версии она пропадает, пока не появится следующее.
  const betaPluginEnabled = settings.plugins.some((p) => p.id === 'beta-updates' && p.enabled);
  const chatModelStatusText = (() => {
    const t = settings.chatModelCheckedAt ? new Date(settings.chatModelCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    switch (settings.chatModelStatus) {
      case 'checking': return 'Проверяется...';
      case 'ok': return `Доступна${t ? ' · ' + t : ''}`;
      case 'not_found': return `Недоступна (404)${t ? ' · ' + t : ''}`;
      case 'temp_unavailable': return `Временно недоступна (429/503)${t ? ' · ' + t : ''}`;
      case 'no_key': return 'Нет API-ключа';
      case 'auth': return 'Ключ отклонён (401/403)';
      case 'cancelled': return `Проверка отменена${t ? ' · ' + t : ''}`;
      case 'error': return `Ошибка проверки${t ? ' · ' + t : ''}`;
      default: return '';
    }
  })();
  const chatModelStatusCls = settings.chatModelStatus === 'ok' ? 'ok' : settings.chatModelStatus === 'checking' || settings.chatModelStatus === 'temp_unavailable' || settings.chatModelStatus === 'cancelled' ? 'warn' : settings.chatModelStatus ? 'err' : '';
  const showUpdatePill =
    !!updateInfo &&
    (updateInfo.status === 'available' ||
      updateInfo.status === 'downloading' ||
      updateInfo.status === 'downloaded' ||
      updateInfo.status === 'checking' ||
      updateInfo.status === 'error') &&
    (!updateInfo.latestVersion || !isPrereleaseVersion(updateInfo.latestVersion) || betaPluginEnabled);
  const updateKind = updateInfo?.latestVersion ? getUpdateKind(updateInfo.currentVersion || appVersion, updateInfo.latestVersion) : 'none';
  const updatePillText = !updateInfo
    ? 'Обновить'
    : devLaunchFailed
      ? '⚠ Не удалось запустить обновление'
      : updateInfo.status === 'checking'
        ? 'Проверка обновлений...'
        : updateInfo.status === 'downloading'
          ? `Скачивание... ${updateInfo.progress}%`
          : updateInfo.status === 'downloaded'
            ? 'Перезапустить и установить'
            : updateInfo.status === 'available'
              ? `Доступно обновление v${updateInfo.latestVersion || ''}${updateInfo.latestVersion && isPrereleaseVersion(updateInfo.latestVersion) ? ' · бета' : updateKind !== 'none' ? ' · ' + updateKindLabel(updateKind) : ''}`
              : updateInfo.status === 'error'
                ? '⚠ Ошибка обновления'
                : updateInfo.channel === 'dev'
                  ? 'Обновить (dev)'
                  : 'Обновить';

  function startSidebarResize(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(520, Math.max(180, startW + (ev.clientX - startX)));
      setSidebarWidth(next);
      if (sidebarCollapsed) setSidebarCollapsed(false);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  return (
    <div
      className="app"
      data-theme={settings.theme}
      data-density={settings.uiDensity || 'comfortable'}
      style={{ ['--accent' as any]: settings.accentColor || '#5b8cff', fontSize: settings.uiFontSize ? `${settings.uiFontSize}px` : undefined }}
      onDragEnter={(e) => { e.preventDefault(); dragCounterRef.current++; setDragActive(true); }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => { e.preventDefault(); dragCounterRef.current--; if (dragCounterRef.current <= 0) { dragCounterRef.current = 0; setDragActive(false); } }}
      onDrop={(e) => { e.preventDefault(); dragCounterRef.current = 0; setDragActive(false); void handleFilesDropped(e.dataTransfer.files); }}
    >
      <NewYearDecor />
      <ClickSpark />
      {dragActive && <div className="drop-overlay"><Paperclip size={18} style={{ verticalAlign: -4, marginRight: 6 }} />Отпустите файлы, чтобы прикрепить их сюда</div>}
      {showSplash && (
        <div className="splash-overlay">
          <AsciiEyeLoader />
          <div className="splash-title"><SplitText text="Onix" delay={70} duration={700} /></div>
          <div className="splash-subtitle"><ShinyText text="Загрузка…" speed={2.4} /></div>
          <div className="splash-bar"><span /></div>
          <div className="splash-version">v{appVersion}</div>
        </div>
      )}
      <div className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <div className="brand-mark">N</div>
            <span>Onix</span>
          </div>
          <div className="mode-switch">
            <button className={`mode-btn ${mode === 'agent' ? 'active' : ''}`} onClick={() => switchMode('agent')}>
              <span className="dot" /> <Bot size={15} style={{ verticalAlign: -3, marginRight: 4 }} />Агент / Код
            </button>
            <button className={`mode-btn ${mode === 'chat' ? 'active' : ''}`} onClick={() => switchMode('chat')}>
              <span className="dot" /> <MessageSquare size={15} style={{ verticalAlign: -3, marginRight: 4 }} />Чат
            </button>
          </div>
        </div>
        <div id="nexus-topbar-chat-slot" className="topbar-chat-slot" />
      {page === 'main' && !zenMode && (
        <div className="top-sessions-bar">
          <button className="icon-btn top-sessions-icon" title={effectiveCollapsed ? 'Показать панель' : 'Скрыть панель'} onClick={() => { setSidebarCollapsed(v => !v); }}>
            {effectiveCollapsed ? <ChevronsRight size={16} /> : <Menu size={16} />}
          </button>
          <button className={`icon-btn top-sessions-icon ${sessionsSearchOpen ? 'active' : ''}`} title="Поиск по сессиям" onClick={() => setSessionsSearchOpen(v => !v)}><Search size={16} /></button>
          {sessionsSearchOpen && (
            <input
              className="input top-sessions-search"
              placeholder="Поиск по сессиям…"
              value={sessionSearch}
              autoFocus
              onChange={(e) => setSessionSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { setSessionSearch(''); setSessionsSearchOpen(false); } }}
            />
          )}
          <div className="top-sessions-scroll">
            {visibleSessions.map((s) => {
              const pinned = (settings.pinnedSessionIds || []).includes(s.id);
              const tokens = sessionTotalTokens(s);
              return (
                <div
                  key={s.id}
                  id={`top-session-tab-${s.id}`}
                  className={`top-session-tab ${s.id === activeSessionId ? 'active' : ''}`}
                  title={`${s.title || 'Без названия'} — ${formatTime(s.updatedAt)} · ${s.messages.length} сообщ.${tokens > 0 ? ` · ~${tokens.toLocaleString('ru-RU')} ток.` : ''}`}
                  onClick={() => { setActiveSessionId(s.id); setPage('main'); }}
                >
                  <span className="top-session-tab-icon">{pinned ? <Pin size={13} /> : mode === 'chat' ? <MessageSquare size={13} /> : <Hammer size={13} />}</span>
                  {editingSessionId === s.id ? (
                    <input
                      className="input top-session-rename"
                      autoFocus
                      value={editingTitle}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onBlur={() => saveSessionTitle(s.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveSessionTitle(s.id);
                        if (e.key === 'Escape') setEditingSessionId(null);
                      }}
                    />
                  ) : (
                    <span
                      className="top-session-tab-title"
                      title="Двойной клик — переименовать"
                      onDoubleClick={(e) => { e.stopPropagation(); setEditingSessionId(s.id); setEditingTitle(s.title || ''); }}
                    >
                      {s.title || 'Без названия'}
                    </span>
                  )}
                  <button className="top-session-tab-pin" title={pinned ? 'Открепить' : 'Закрепить'} onClick={(e) => { e.stopPropagation(); togglePinSession(s.id); }}><Pin size={12} /></button>
                  <button className="top-session-tab-close" title="Удалить" onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }}><X size={13} /></button>
                </div>
              );
            })}
            {visibleSessions.length === 0 && (
              <span className="top-sessions-empty">{sessionSearch.trim() ? 'Ничего не найдено' : 'Пока пусто — нажми +'}</span>
            )}
          </div>
          <button className="icon-btn top-sessions-icon top-sessions-plus" title={mode === 'chat' ? 'Новый чат' : 'Новая задача'} onClick={newSession}>+</button>
        </div>
      )}


        <div className="topbar-right">
          <button className={`icon-btn ${zenMode ? 'active' : ''}`} title="Zen-режим: скрыть панели" onClick={() => setZenMode((v) => !v)} style={{ fontSize: 11, fontWeight: 800 }}>ZEN</button>
          <button className={`icon-btn ${page === 'settings' ? 'active' : ''}`} title="Настройки" onClick={() => setPage(page === 'settings' ? 'main' : 'settings')}><Settings size={17} /></button>
        </div>
      </div>

      <div className="workspace">
        <aside className={`sidebar ${effectiveCollapsed ? 'collapsed' : ''}`} style={{ width: effectiveCollapsed ? 52 : sidebarWidth, minWidth: effectiveCollapsed ? 52 : sidebarWidth }}>
          <div className="sidebar-header">
            <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
              <button className="icon-btn sidebar-toggle" title={effectiveCollapsed ? 'Показать панель' : 'Скрыть панель'} onClick={() => { setZenMode(false); setSidebarCollapsed(v => !v); }}>
                {effectiveCollapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
              </button>
            </div>
          </div>
          {!effectiveCollapsed && (
            <>
              <div className="sidebar-footer">
                {showUpdatePill && (
                <button
                  className={`update-pill ${updateInfo?.status || ''}`}
                  onClick={handleUpdatePillClick}
                  disabled={updateInfo?.status === 'checking' || updateInfo?.status === 'downloading'}
                  title={updateInfo?.message || 'Обновление Onix — только по нажатию, без автопроверок'}
                >
                  {updateInfo?.status === 'downloading' && (
                    <span className="update-pill-progress" style={{ width: `${updateInfo.progress}%` }} />
                  )}
                  <span className="update-pill-label">
                    <span className="update-pill-icon"><Download size={13} /></span>
                    <span className="update-pill-text">{updatePillText}</span>
                  </span>
                </button>
                )}
                {phonePluginEnabled && (
                  <button className={`sidebar-link ${page === 'phone' ? 'active' : ''}`} onClick={() => setPage(page === 'phone' ? 'main' : 'phone')}>
                    <span><Smartphone size={16} style={{ verticalAlign: -3 }} /></span> Телефон
                  </button>
                )}
                <button className={`sidebar-link ${page === 'agents' ? 'active' : ''}`} onClick={() => setPage(page === 'agents' ? 'main' : 'agents')}>
                  <span><Bot size={16} style={{ verticalAlign: -3 }} /></span> Агенты <span className="badge">3</span>
                </button>
                <button className={`sidebar-link ${page === 'plugins' ? 'active' : ''}`} onClick={() => setPage(page === 'plugins' ? 'main' : 'plugins')}>
                  <span><Puzzle size={16} style={{ verticalAlign: -3 }} /></span> Плагины <span className="badge">{settings.plugins.filter(p => p.enabled).length}/{settings.plugins.length}</span>
                </button>
                <button className={`sidebar-link ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage(page === 'settings' ? 'main' : 'settings')}>
                  <span><Settings size={16} style={{ verticalAlign: -3 }} /></span> Настройки / API-ключи
                </button>
                <div className="sidebar-version">
                  <span title="Установленная версия">Onix v{appVersion}</span>
                  <button className={`sidebar-version-check ${updateInfo?.status === 'checking' ? 'checking' : ''}`} title="Проверить обновления" disabled={updateInfo?.status === 'checking'} onClick={handleCheckUpdates}><RefreshCw size={13} /></button>
                </div>
                {updateInfo && (updateInfo.status === 'not-available' || updateInfo.status === 'error') && (
                  <div className="sidebar-update-status" title={updateInfo.message || ''}>
                    {updateInfo.status === 'not-available'
                      ? `✓ Актуальная версия${lastUpdateCheckAt ? ` · проверено в ${new Date(lastUpdateCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
                      : `Ошибка проверки${lastUpdateCheckAt ? ` · ${new Date(lastUpdateCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''} — нажми пилюлю выше или кнопку обновления ещё раз`}
                  </div>
                )}
              </div>
            </>
          )}
          {effectiveCollapsed && (
            <div className="sidebar-collapsed-actions">
              {showUpdatePill && (
                <button className="update-pill collapsed-pill" title={updatePillText} onClick={handleUpdatePillClick}>
                  <span className="update-pill-label"><span className="update-pill-icon"><Download size={13} /></span></span>
                </button>
              )}
              <button className="icon-btn" title="Новый" onClick={newSession}>+</button>
              {phonePluginEnabled && (
                <button className={`icon-btn ${page === 'phone' ? 'active' : ''}`} title="Телефон" onClick={() => setPage(page === 'phone' ? 'main' : 'phone')}><Smartphone size={17} /></button>
              )}
              <button className={`icon-btn ${page === 'agents' ? 'active' : ''}`} title="Агенты" onClick={() => setPage(page === 'agents' ? 'main' : 'agents')}><Bot size={17} /></button>
              <button className={`icon-btn ${page === 'plugins' ? 'active' : ''}`} title="Плагины" onClick={() => setPage(page === 'plugins' ? 'main' : 'plugins')}><Puzzle size={17} /></button>
              <button className={`icon-btn ${page === 'settings' ? 'active' : ''}`} title="Настройки" onClick={() => setPage(page === 'settings' ? 'main' : 'settings')}><Settings size={17} /></button>
            </div>
          )}
        </aside>
        {!effectiveCollapsed && <div className="resize-handle resize-handle-v" onMouseDown={startSidebarResize} title="Потяни, чтобы изменить ширину" />}

        <main className="content">
          <React.Suspense fallback={<div style={{ padding: 24 }}><div className="skeleton-card" /><div className="skeleton-line" style={{ width: '70%' }} /><div className="skeleton-line" style={{ width: '85%' }} /></div>}>
          {page === 'settings' && (
            <div className="page-enter" key="settings">
            <SettingsPage
              settings={settings}
              currentVersion={appVersion}
              onShowWhatsNew={() => setWhatsNewOpen(true)}
              onThemeChange={(theme) => updateSettings({ theme })}
              onAppearanceChange={(patch) => updateSettings(patch)}
              sessions={sessions}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              updateProvider={updateProvider}
              onTest={handleTestProvider}
              onLoadModels={handleLoadModels}
              testStatus={testStatus}
              modelsStatus={modelsStatus}
            />
            </div>
          )}
          {page === 'phone' && phonePluginEnabled && (
            <div className="page-enter" key="phone">
            <PhonePage />
            </div>
          )}
          {page === 'agents' && (
            <div className="page-enter" key="agents">
            <AgentsPage
              settings={settings}
              onApplyPreset={handleAgentPreset}
              updateAgent={updateAgent}
              onAutoPickAgent={handleAutoPickAgent}
              onAddAgent={handleAddAgent}
              onAddAgents={handleAddAgents}
              onAutoPickForTask={handleAutoPickAgentsForTask}
              onDeleteAgent={handleDeleteAgent}
              onAutoPickAll={handleAutoPickAll}
              picking={autoPicking}
              onToggleAutoCheck={(value) => updateSettings({ autoCheckAgentsBeforeRun: value })}
            />
            </div>
          )}
          {page === 'plugins' && (
            <div className="page-enter" key="plugins">
            <PluginsPage
              plugins={settings.plugins}
              onToggle={togglePlugin}
              onInstallPlugins={handleInstallPlugins}
              onRefreshInstalled={refreshInstalledPluginsFromDisk}
              onRemovePlugin={handleRemovePlugin}
              onUpdatePlugin={handleUpdatePlugin}
            />
            </div>
          )}
          {page === 'main' && mode === 'chat' && (
            <ChatView
              session={activeSession?.mode === 'chat' ? activeSession : null}
              input={input}
              setInput={setInput}
              onSend={handleSendChat}
              isGenerating={isGenerating || agentBusy}
              onStop={agentBusy ? stopPipeline : stopGenerating}
              pipelineMode={pipelineMode}
              onPipelineModeChange={setPipelineMode}
              onRunPipeline={(task, kind) => { void handleRunPipeline(task, kind); }}
              noKey={noKey}
              providerName={activeProvider.name}
              pluginCommands={[...collectPluginCommands(settings.plugins, 'chat'), ...collectMcpCommands(settings.mcpServers), ...collectSkillCommands(settings.skills)]}
              attachments={chatAttachments}
              onAttachmentsChange={setChatAttachments}
              compareOn={compareOn}
              onToggleCompare={(v) => setCompareOn(v)}
              compareSecondKey={`${compareSecond.provider}::${compareSecond.model}`}
              onCompareSecondChange={(key) => {
                const [provider, model] = key.split('::');
                if (provider && model) {
                  const next = { provider: provider as ProviderId, model };
                  setCompareSecond(next);
                  updateSettings({ compareSecondModel: next });
                }
              }}
              modelOptions={settings.providers.flatMap((p) => p.models.map((m) => ({ key: `${p.id}::${m}`, label: `${p.name} — ${m}` })))}
              compareResults={compareResults}
              onPickBest={handlePickBest}
              theme={settings.theme}
              accentColor={settings.accentColor}
              readingUntil={eyeReading?.until ?? null}
              readingDurationMs={eyeReading?.durationMs ?? 0}
              chatModelStatusText={chatModelStatusText}
              chatModelStatusCls={chatModelStatusCls}
              chatModelStatusMessage={settings.chatModelStatusMessage}
              chatAutoPicking={chatPicking}
              reasoningEffort={settings.reasoningEffort}
              onReasoningEffortChange={(v: ReasoningEffort) => updateSettings({ reasoningEffort: v })}
              onAutoPickChatModel={handleAutoPickChatModel}
              onEditAndResend={handleEditAndResend}
              onRegenerate={handleRegenerate}
              onOpenSettings={() => setPage('settings')}
              currentModelKey={`${settings.activeChatModel.provider}::${settings.activeChatModel.model}`}
              onModelChange={(key) => {
                const [provider, model] = key.split('::');
                if (provider && model) setActiveModel(provider as ProviderId, model);
              }}
            />
          )}
          {page === 'main' && mode === 'agent' && (
            <AgentView
              session={activeSession?.mode === 'agent' ? activeSession : null}
              agentInput={agentInput}
              setAgentInput={setAgentInput}
              pipelineMode={pipelineMode}
              onPipelineModeChange={setPipelineMode}
              onRun={handleRunPipeline}
              onStopPipeline={stopPipeline}
              busy={agentBusy || agentChatGenerating}
              runs={pipelineRuns.filter((r) => r.sessionId && r.sessionId === (activeSession?.id || activeSessionId))}
              openFiles={openFiles}
              activeFile={activeFile}
              selectedFileName={selectedFileName}
              setSelectedFileName={setSelectedFileName}
              terminalLines={terminalLines}
              onExport={exportActiveFile}
              exportEnabled={pluginHookEnabled(settings.plugins, 'onExport', 'export')}
              pluginCommands={[...collectPluginCommands(settings.plugins, 'agent'), ...collectMcpCommands(settings.mcpServers), ...collectSkillCommands(settings.skills)]}
              onOpenAgents={() => setPage('agents')}
              projectRoot={projectRoot}
              projectFiles={projectFiles}
              onPickProject={handlePickProject}
              onOpenProjectFile={handleOpenProjectFile}
              onEditorChange={handleEditorChange}
              onCloseFile={handleCloseFile}
              onRunFile={handleRunFile}
              attachments={agentAttachments}
              onAttachmentsChange={setAgentAttachments}
              onImplementPlan={handleImplementPlan}
              lastBackup={lastBackup}
              onRollback={handleRollbackFile}
              gitEntries={gitEntries}
              gitIsRepo={gitIsRepo}
              onRefreshGit={refreshGitStatus}
              onGitFileClick={handleGitFileDiff}
              gitDraft={gitDraft}
              onGitDraftChange={setGitDraft}
              onGitCommit={handleGitCommit}
              onGitGenerateMessage={handleGitGenerateMessage}
              onSearchProject={handleSearchProject}
              theme={settings.theme}
              editorFontSize={settings.editorFontSize}
              zenMode={zenMode}
            />
          )}
          </React.Suspense>
        </main>
      </div>

      <footer className="statusbar">
        <span title="Git-ветка">⎇ {gitBranch || (gitIsRepo ? '—' : 'не git')}</span>
        <span title="Папка проекта">{projectRoot ? projectRoot.split(/[\\/]/).filter(Boolean).pop() : 'без папки'}</span>
        <span title="Активная модель">{settings.activeChatModel.provider}/{settings.activeChatModel.model}</span>
        <span className="statusbar-ctx" title="Токены активной сессии (оценка относительно окна 128k)">
          <span className="statusbar-ctx-bar"><span style={{ width: `${Math.min(100, Math.round((activeSession ? sessionTotalTokens(activeSession) : 0) / 1280))}%`, background: (activeSession ? sessionTotalTokens(activeSession) : 0) > 108800 ? '#f06a6a' : (activeSession ? sessionTotalTokens(activeSession) : 0) > 76800 ? '#f2c94c' : '#3ecf8e' }} /></span>
          сессия: ~{(activeSession ? sessionTotalTokens(activeSession) : 0).toLocaleString('ru-RU')} ток.
        </span>
        <span style={{ marginLeft: 'auto' }} title="Последний ответ">
          {(() => {
            const last = activeSession ? [...activeSession.messages].reverse().find((m) => m.role === 'assistant') : undefined;
            return last ? `ответ ${formatTime(last.createdAt)}` : 'нет ответов';
          })()}
        </span>
        <span>v{appVersion}</span>
      </footer>

      <div className="toast-stack">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast toast-${t.kind} ${t.text.includes('Ответ готов') ? 'clickable' : ''}`}
            title={t.text.includes('Ответ готов') ? 'Перейти к чату' : undefined}
            onClick={() => {
              setToasts((prev) => prev.filter((x) => x.id !== t.id));
              if (t.text.includes('Ответ готов')) { setPage('main'); setMode('chat'); }
            }}
          >
            {t.text}
          </div>
        ))}
      </div>

      {paletteOpen && (
        <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setPaletteOpen(false); }}>
          <div className="modal-card palette-card">
            <input
              className="input palette-input"
              autoFocus
              placeholder="Команды, сессии, модели… (Esc — закрыть)"
              value={paletteQuery}
              onChange={(e) => { setPaletteQuery(e.target.value); setPaletteActiveIndex(0); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { setPaletteOpen(false); return; }
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (filteredPaletteItems.length) setPaletteActiveIndex((i) => (i + 1) % filteredPaletteItems.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (filteredPaletteItems.length) setPaletteActiveIndex((i) => (i - 1 + filteredPaletteItems.length) % filteredPaletteItems.length);
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const it = filteredPaletteItems[paletteActiveIndex];
                  if (it) { setPaletteOpen(false); it.run(); }
                }
              }}
            />
            <div className="palette-list">
              {filteredPaletteItems.map((it, idx) => (
                <button
                  key={it.id}
                  data-palette-idx={idx}
                  className={`palette-item ${idx === paletteActiveIndex ? 'active' : ''}`}
                  onMouseEnter={() => setPaletteActiveIndex(idx)}
                  onClick={() => { setPaletteOpen(false); it.run(); }}
                >
                  <span>{it.label}</span>
                  <span className="palette-hint">{it.hint}</span>
                </button>
              ))}
              {filteredPaletteItems.length === 0 && <div className="small-muted" style={{ padding: 12 }}>Ничего не найдено.</div>}
            </div>
          </div>
        </div>
      )}

      {shortcutsOpen && (
        <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShortcutsOpen(false); }}>
          <div className="modal-card">
            <div className="modal-title"><Keyboard size={17} style={{ verticalAlign: -3, marginRight: 6 }} />Горячие клавиши</div>
            <div className="shortcuts-list">
              <div><kbd>Ctrl+K</kbd> — командная палитра (сессии, модели, действия)</div>
              <div><kbd>Shift+Tab</kbd> — цикл Chat → Plan → Build (в агенте)</div>
              <div><kbd>Enter</kbd> — отправить сообщение · <kbd>Shift+Enter</kbd> — новая строка</div>
              <div><kbd>Ctrl+V</kbd> — вставить картинку в чат/агента</div>
              <div><kbd>@файл</kbd> — подставить файл проекта в задачу агента</div>
              <div><kbd>?</kbd> — это окно · <kbd>Esc</kbd> — закрыть окна</div>
              <div><kbd>Двойной клик</kbd> по сессии — переименовать</div>
            </div>
            <div className="modal-actions">
              <button className="btn primary" onClick={() => setShortcutsOpen(false)}>Понятно</button>
            </div>
          </div>
        </div>
      )}

      {pendingDiskWrite && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Запись файла в проект">
          <div className="modal-card">
            <div className="modal-title"><Save size={17} style={{ verticalAlign: -3, marginRight: 6 }} />Записать результат в проект на диске?</div>
            <div className="modal-text">
              {projectRoot ? (
                <>
                  Агент завершил работу. Записать финальный файл в выбранный проект?
                </>
              ) : (
                <>
                  Агент завершил работу, но папка проекта ещё не выбрана. Выбери папку (можно сразу создать новую в проводнике кнопкой «Новая папка»)
                  и код будет записан в файл внутри неё.
                </>
              )}
            </div>
            <div className="modal-path">
              {pendingDiskWrite.files.map((f) => (
                <div key={f.relPath}>{projectRoot ? `${projectRoot}\\${f.relPath}` : f.relPath}</div>
              ))}
            </div>
            {pendingDiskWrite.files.length > 0 && (
              <div className="diff-box">
                <div className="diff-head">
                  <span>Изменения на диске:</span>
                  {pendingDiskWrite.files.length > 1 && (
                    <span className="diff-file-chips">
                      {pendingDiskWrite.files.map((f) => (
                        <button key={f.relPath} className={`pane-btn ${diffRel === f.relPath ? 'active' : ''}`} onClick={() => setDiffRel(f.relPath)}>{f.relPath}</button>
                      ))}
                    </span>
                  )}
                </div>
                <div className="diff-view">
                  {pendingDiff?.isNew ? (
                    <div><div className="diff-line add">+ новый файл ({pendingDiff.totalLines} строк)</div>{pendingDiff.lines.slice(0, 120).map((l, i) => <div key={`new-${i}-${l.text}`} className={`diff-line ${l.type}`}>{l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}{l.text}</div>)}{((pendingDiff?.lines || []).length) > 120 && <div className="diff-line same">… ещё {((pendingDiff?.lines || []).length) - 120} строк</div>}</div>
                  ) : (
                    <div>
                      <div className="diff-summary">{!pendingDiff || pendingDiff.changed === 0 ? 'Без изменений относительно диска' : `Изменено строк: ${pendingDiff.changed}`}</div>
                      {(pendingDiff?.lines || []).slice(0, 300).map((l, i) => (
                        <div key={`chg-${i}-${l.text}`} className={`diff-line ${l.type}`}>{l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}{l.text}</div>
                      ))}
                      {(pendingDiff?.lines.length || 0) > 300 && <div className="diff-line same">… ещё {(pendingDiff!.lines.length) - 300} строк</div>}
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="modal-note">
              Если нажать «Нет» — ничего на диск не запишется, код останется только во внутренней вкладке Onix.
            </div>
            <div className="modal-actions">
              <button className="btn ghost" onClick={handleDeclineDiskWrite} disabled={diskWriteBusy}>
                Нет, не записывать
              </button>
              <button className="btn primary" onClick={handleConfirmDiskWrite} disabled={diskWriteBusy}>
                {diskWriteBusy ? 'Записываем...' : projectRoot ? 'Да, записать' : 'Выбрать папку и записать'}
              </button>
            </div>
          </div>
        </div>
      )}

      {whatsNewOpen && getChangelog(appVersion) && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Что нового" onClick={(e) => { if (e.target === e.currentTarget) closeWhatsNew(); }}>
          <div className="modal-card">
            <div className="modal-title"><Sparkles size={17} style={{ verticalAlign: -3, marginRight: 6 }} /><BlurText text={`Что нового в v${getChangelog(appVersion)!.version}`} delay={60} /></div>
            <div className="modal-text" style={{ marginBottom: 8 }}>{getChangelog(appVersion)!.title}</div>
            <ul className="whatsnew-list">
              {getChangelog(appVersion)!.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <div className="modal-actions">
              <button className="btn primary" onClick={closeWhatsNew}>
                Понятно
              </button>
            </div>
          </div>
        </div>
      )}

      {starPromptOpen && !whatsNewOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Поставь звезду на GitHub" onClick={(e) => { if (e.target === e.currentTarget) snoozeStarPrompt(); }}>
          <div className="modal-card">
            <div className="modal-title">⭐ Нравится Onix?</div>
            <div className="modal-text" style={{ marginBottom: 8 }}>
              Поставь 5 звёзд репозиторию на GitHub — это бесплатно и помогает проекту расти.
              Там же можно следить за новыми релизами.
            </div>
            <div className="modal-actions">
              <button className="btn ghost" onClick={snoozeStarPrompt}>Потом</button>
              <button className="btn ghost" onClick={closeStarPromptForever}>Уже поставил</button>
              <button
                className="btn primary"
                onClick={() => {
                  closeStarPromptForever();
                  void window.nexus?.plugins?.openExternal(STAR_URL);
                }}
              >
                ⭐ Поставить звезду
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
