import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentProfile,
  AppSettings,
  Attachment,
  ChatSession,
  Message,
  ModelSelection,
  Mode,
  ModelCheckStatus,
  PipelineKind,
  PipelineRun,
  PluginDef,
  ProjectFileEntry,
  ProviderConfig,
  ReasoningEffort,
  ProviderId,
  TokenUsage,
  UpdateStateInfo,
} from './types';
import { getUpdateKind, isPrereleaseVersion, updateKindLabel } from './lib/version';
import { readingDurationMs } from './lib/eyeReading';
import { getChangelog } from './lib/changelog';
import { DEFAULT_PLUGINS, DEFAULT_SETTINGS, LEGACY_AGENT_PROMPTS, createSession, uid } from './lib/defaults';
import { getDemoResponse, runPipeline, detectLanguageAndFile, extractCode, parseMultiFileOutput, stageLabelFor } from './lib/pipeline';
import { AGENT_PRESETS, pickAgentsFromModelReply, presetToAgent } from './lib/agentPresets';
import { classifyTaskIntent } from './lib/taskIntent';
import { collectMcpCommands, collectPluginCommands, collectSkillCommands, manifestToPluginDef, pluginHookEnabled } from './lib/plugins';
import { computeLineDiff } from './lib/diff';
import { MAX_ATTACHMENTS_PER_MESSAGE, filesToAttachments } from './lib/attachments';
import { buildModelCandidates, classifyProbeError, findAvailableModel, providerHasKey, sendChat, summarizeProbeAttempts, testProvider, listModels, withUsageCost } from './lib/providers';
import { normalizePersistedState } from './lib/stateValidation';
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

interface CompareSide {
  modelLabel: string;
  text: string;
  usage?: TokenUsage;
  loading: boolean;
  error?: string;
}

interface CompareResult {
  id: string;
  prompt: string;
  a: CompareSide;
  b: CompareSide;
}

const STORE_KEY = 'nexus-state-v1';

function loadLocal(): { settings: Partial<AppSettings>; sessions: ChatSession[]; activeSessionId: string | null } | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    return normalizePersistedState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function saveLocal(state: any) {
  try {
    let toSave = state;
    // В localStorage ключи не храним открытым текстом, если есть Electron-стор
    // (там main-процесс шифрует их через safeStorage).
    if (window.nexus?.store) {
      const clone = JSON.parse(JSON.stringify(state));
      const providers = clone?.settings?.providers;
      if (Array.isArray(providers)) {
        for (const p of providers) p.apiKey = '';
      }
      toSave = clone;
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(toSave));
  } catch {}
}

async function persistState(state: any) {
  saveLocal(state);
  try {
    await window.nexus?.store.set('state', state);
  } catch {}
}

async function hydrateState(): Promise<{ settings: Partial<AppSettings>; sessions: ChatSession[]; activeSessionId: string | null } | null> {
  try {
    const fromStore = (await window.nexus?.store.get('state')) as any;
    const valid = normalizePersistedState(fromStore);
    if (valid) return valid;
  } catch {}
  return loadLocal();
}

function mergeSettings(saved: Partial<AppSettings> | null | undefined): AppSettings {
  if (!saved) return DEFAULT_SETTINGS;
  const savedProviders = Array.isArray(saved.providers) ? saved.providers : [];
  const savedAgents = Array.isArray(saved.agents) ? saved.agents : [];
  const savedPlugins = Array.isArray(saved.plugins) ? saved.plugins : [];
  // merge providers/models so new defaults appear
  const RETIRED_MODELS = new Set(['gemini-3.8-flash']);
  const providers = DEFAULT_SETTINGS.providers.map((def) => {
    const s = savedProviders.find((p) => p && p.id === def.id);
    if (!s) return def;
    const savedModels = (s.models || []).filter((m) => !RETIRED_MODELS.has(m));
    return { ...def, ...s, models: Array.from(new Set([...(def.models || []), ...savedModels])) };
  });
  // keep any custom providers user might have added in future
  const extra = savedProviders.filter((p) => p && !providers.find((d) => d.id === p.id));
  const agents = DEFAULT_SETTINGS.agents.map((def) => {
    const s = savedAgents.find((a) => a && a.role === def.role && !a.id);
    if (!s) return def;
    const legacy = LEGACY_AGENT_PROMPTS[def.role as 'coder' | 'reviewer' | 'fixer'] || [];
    const systemPrompt = legacy.includes(s.systemPrompt) ? def.systemPrompt : (s.systemPrompt || def.systemPrompt);
    return { ...def, ...s, systemPrompt, modelStatus: s.modelStatus || 'unknown' };
  });
  // Пользовательские агенты (с id) сохраняются как есть, в исходном порядке после встроенных
  const customAgents = savedAgents.filter((a) => !!a?.id);
  const allAgents = [...agents, ...customAgents];
  const builtinPlugins = DEFAULT_SETTINGS.plugins.map((def) => {
    const s = savedPlugins.find((p) => p && p.id === def.id);
    // сохраняем только enabled/disabled пользователя, метаданные берём из актуальных встроенных
    return s ? { ...def, enabled: s.enabled } : def;
  });
  const builtinIds = new Set(DEFAULT_PLUGINS.map((p) => p.id));
  const savedUserPlugins = savedPlugins.filter((p) => p && !builtinIds.has(p.id));
  const plugins = [...builtinPlugins, ...savedUserPlugins];
  // MCP-коннекторы и скиллы: дефолты + пользовательские (по id, пользовательский enabled сохраняется)
  const mergeById = <T extends { id: string }>(defs: T[] | undefined, savedList: T[] | undefined): T[] => {
    const defsList = defs || [];
    const savedListSafe = savedList || [];
    const merged = defsList.map((def) => {
      const s = savedListSafe.find((x) => x.id === def.id);
      return s ? { ...def, ...s } : def;
    });
    const extraItems = savedListSafe.filter((x) => !defsList.some((d) => d.id === x.id));
    return [...merged, ...extraItems];
  };
  const mcpServers = mergeById(DEFAULT_SETTINGS.mcpServers, Array.isArray(saved.mcpServers) ? saved.mcpServers : []);
  const skills = mergeById(DEFAULT_SETTINGS.skills, Array.isArray(saved.skills) ? saved.skills : []);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    providers: [...providers, ...extra],
    agents: allAgents,
    plugins,
    mcpServers,
    skills,
    activeChatModel: saved.activeChatModel || DEFAULT_SETTINGS.activeChatModel,
  };
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatTime(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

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
        const ui: any = (saved as any).agentUi;
        if (ui) {
          if (ui.pipelineMode === 'plan' || ui.pipelineMode === 'build' || ui.pipelineMode === 'chat') setPipelineMode(ui.pipelineMode);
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

  async function handleAutoPickChatModel() {
    const provider = getActiveProvider();
    const currentModel = settings.activeChatModel.model;
    if (!providerHasKey(provider)) {
      updateSettings({
        chatModelStatus: 'no_key',
        chatModelCheckedAt: Date.now(),
        chatModelStatusMessage: `Не задан API-ключ для ${provider.name}. Вставь ключ в Настройках.`,
      });
      return;
    }
    setChatPicking(true);
    updateSettings({ chatModelStatus: 'checking', chatModelStatusMessage: 'Проверяем доступные модели провайдера...' });
    try {
      let prov = provider;
      try {
        const refreshed = await listModels(provider);
        if (refreshed.length) {
          const merged = Array.from(new Set([...(provider.models || []), ...refreshed]));
          prov = { ...provider, models: merged };
          updateProvider(provider.id, { models: merged });
        }
      } catch {}
      const knownGood = settings.agents
        .filter((a) => a.provider === provider.id && a.modelStatus === 'ok' && a.model)
        .map((a) => a.model);
      const candidates = buildModelCandidates(prov, currentModel, knownGood);
      const found = await findAvailableModel(prov, candidates, { maxAttempts: 6 });
      const checkedAt = Date.now();
      if (found.model) {
        if (found.model !== currentModel) setActiveModel(provider.id, found.model);
        updateSettings({
          chatModelStatus: 'ok',
          chatModelCheckedAt: checkedAt,
          chatModelStatusMessage: found.model === currentModel
            ? `Модель ${found.model} доступна.`
            : `Автоподбор: выбрана доступная модель ${found.model}. Проверено: ${summarizeProbeAttempts(found.attempts)}`,
        });
      } else {
        const last = found.attempts[found.attempts.length - 1];
        const status: ModelCheckStatus =
          last?.kind === 'not_found' ? 'not_found' : last?.kind === 'temp_unavailable' ? 'temp_unavailable' : last?.kind === 'auth' ? 'auth' : last?.kind === 'no_key' ? 'no_key' : 'error';
        updateSettings({
          chatModelStatus: status,
          chatModelCheckedAt: checkedAt,
          chatModelStatusMessage: `Рабочая модель не найдена. Проверено: ${summarizeProbeAttempts(found.attempts)}`,
        });
      }
    } finally {
      setChatPicking(false);
    }
  }

  async function handleSendChat(overrideText?: string, overrideHistory?: Message[], overrideAttachments?: Attachment[], targetSession?: ChatSession | null) {
    // Защита: если сюда случайно прилетел параметр события клика (кнопка без обёртки) — не падаем, берём текст из поля.
    const hasOverride = typeof overrideText === 'string';
    let text = (hasOverride ? (overrideText as string) : input).trim();
    const isAgentChat = targetSession?.mode === 'agent';
    if (!text || (isAgentChat ? agentChatGenerating : isGenerating)) return;
    // OpenCode-стиль JS-плагины: хук chat.message может изменить текст перед отправкой
    try {
      const hookIds = settings.plugins.filter((p) => p.enabled && !p.error && p.format === 'opencode-js' && (p.contributes?.hooks || []).includes('chat.message')).map((p) => p.id);
      const runHooks = window.nexus?.plugins?.runChatMessageHooks;
      if (hookIds.length && runHooks) {
        const r = await runHooks(hookIds, text);
        if (r && typeof r.text === 'string' && r.text.trim()) text = r.text.trim();
      }
    } catch {}
    if (!text) return;
    let session = targetSession || activeSession;
    if (!session) {
      session = ensureSessionForMode(targetSession ? targetSession.mode : 'chat');
    }
    if (compareOn && !hasOverride) {
      setInput('');
      await handleCompareSend(text);
      return;
    }
    const sentAttachments = overrideAttachments ?? chatAttachments;
    const userMsg: Message = {
      id: uid('m'),
      role: 'user',
      content: text,
      createdAt: Date.now(),
      ...(sentAttachments.length ? { attachments: sentAttachments } : {}),
    };
    const asstId = uid('m');
    const asstMsg: Message = { id: asstId, role: 'assistant', content: '', createdAt: Date.now(), model: `${settings.activeChatModel.provider}/${settings.activeChatModel.model}` };

    updateSession(session.id, (s) => ({
      ...s,
      title: s.messages.length === 0 ? text.slice(0, 40) : s.title,
      messages: [...s.messages, userMsg, asstMsg],
      updatedAt: Date.now(),
    }));
    setInput('');
    setChatAttachments([]);
    if (isAgentChat) {
      agentChatBusyRef.current = true;
      setAgentChatGenerating(true);
    } else {
      setIsGenerating(true);
    }
    const startedAt = Date.now();
    const readDurationMs = readingDurationMs(text, settings.eyeReadingShortSec, settings.eyeReadingLongSec);
    const readUntil = startedAt + readDurationMs;
    setEyeReading({ until: readUntil, durationMs: readDurationMs });
    let capturedUsage: TokenUsage | undefined;
    const controller = new AbortController();
    const runId = ++chatRunCounterRef.current;
    chatRunRef.current = { runId, controller, sessionId: session.id, asstId };
    const isCurrent = () => chatRunRef.current?.runId === runId;
    let partialText = '';

    const provider = getActiveProvider();
    const useDemo = !providerHasKey(provider);

    try {
      if (useDemo) {
        const demo = getDemoResponse(text);
        // simulate streaming
        let acc = '';
        for (const ch of demo) {
          if (!isCurrent()) break;
          acc += ch;
          await new Promise((r) => setTimeout(r, 8));
          if (Date.now() < readUntil) continue; // глаз ещё «читает» — текст придерживаем
          const snap = acc;
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: snap } : m)),
            updatedAt: Date.now(),
          }));
        }
        if (isCurrent() && acc) {
          const snapAll = acc;
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: snapAll } : m)),
            updatedAt: Date.now(),
          }));
        }
        if (isCurrent()) {
          const estIn = Math.ceil(text.length / 4);
          const estOut = Math.ceil(acc.length / 4);
          const usage = withUsageCost(settings.activeChatModel.model, { inputTokens: estIn, outputTokens: estOut, totalTokens: estIn + estOut, durationMs: Date.now() - startedAt });
          updateSession(session!.id, (s) => ({ ...s, messages: s.messages.map((m) => (m.id === asstId ? { ...m, usage } : m)) }));
        }
      } else {
        const history = overrideHistory ? [...overrideHistory, userMsg] : [...(sessions.find((s) => s.id === session!.id)?.messages || []), userMsg].filter((m) => m.id !== asstId);
        let acc = '';
        let flushed = '';
        let lastFlush = 0;
        let readFlushTimer: ReturnType<typeof setTimeout> | undefined;
        const flushTokens = (force = false) => {
          if (!isCurrent()) return;
          const now = Date.now();
          if (!force && now < readUntil) {
            // Фаза чтения: токены копятся в буфере и покажутся со стартом фазы «Пишу».
            if (readFlushTimer) clearTimeout(readFlushTimer);
            readFlushTimer = setTimeout(() => flushTokens(true), Math.max(0, readUntil - now + 10));
            return;
          }
          if (!force && now - lastFlush < 100) return;
          lastFlush = now;
          flushed = acc;
          const snap = acc;
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: snap } : m)),
            updatedAt: Date.now(),
          }));
        };
        // Автопроверка/автоподбор модели перед отправкой (как у агентов) + запасные модели при 404/503.
        let effectiveModel = settings.activeChatModel.model;
        let attemptCandidates: string[] = [effectiveModel];
        if ((settings.chatAutoPickBeforeSend ?? true) && providerHasKey(provider)) {
          try {
            const knownGood = settings.agents.filter((a) => a.provider === provider.id && a.modelStatus === 'ok' && a.model).map((a) => a.model);
            const cands = buildModelCandidates(provider, effectiveModel, knownGood);
            const found = await findAvailableModel(provider, cands, { maxAttempts: 5, signal: controller.signal });
            if (found.model) {
              attemptCandidates = [found.model, ...cands.filter((m) => m !== found.model)];
              if (found.model !== effectiveModel) {
                effectiveModel = found.model;
                setActiveModel(provider.id, found.model);
              }
              updateSettings({ chatModelStatus: 'ok', chatModelCheckedAt: Date.now(), chatModelStatusMessage: `Модель ${found.model} доступна.` });
            }
          } catch {}
        }
        let lastSendError: any = null;
        for (let attemptIdx = 0; attemptIdx < 4; attemptIdx++) {
          const modelToTry = attemptCandidates[attemptIdx] || effectiveModel;
          acc = '';
          partialText = '';
          flushed = '';
          capturedUsage = undefined;
          try {
            await sendChat({
              provider,
              model: modelToTry,
              messages: history,
              temperature: 0.7,
              reasoningEffort: settings.reasoningEffort,
              stream: true,
              signal: controller.signal,
              onUsage: (u) => { capturedUsage = u; },
              onToken: (token) => {
                if (!isCurrent()) return;
                acc += token;
                partialText = acc;
                flushTokens(false);
              },
            });
            if (modelToTry !== effectiveModel) {
              effectiveModel = modelToTry;
              setActiveModel(provider.id, modelToTry);
              updateSettings({ chatModelStatus: 'ok', chatModelCheckedAt: Date.now(), chatModelStatusMessage: `Автоподбор при ошибке: выбрана доступная модель ${modelToTry}.` });
            } else if (attemptIdx > 0) {
              updateSettings({ chatModelStatus: 'ok', chatModelCheckedAt: Date.now(), chatModelStatusMessage: `Модель ${modelToTry} доступна.` });
            }
            lastSendError = null;
            break;
          } catch (err: any) {
            lastSendError = err;
            if (!isCurrent() || controller.signal.aborted) throw err;
            const kind = classifyProbeError(err).kind;
            const status: ModelCheckStatus = kind === 'not_found' ? 'not_found' : kind === 'temp_unavailable' ? 'temp_unavailable' : kind === 'auth' ? 'auth' : kind === 'no_key' ? 'no_key' : 'error';
            updateSettings({ chatModelStatus: status, chatModelCheckedAt: Date.now(), chatModelStatusMessage: String(err?.message || err).slice(0, 300) });
            if (kind !== 'not_found' && kind !== 'temp_unavailable') throw err;
            if (attemptIdx >= 3 || !attemptCandidates[attemptIdx + 1]) throw err;
            // следующая доступная модель из списка попробуется автоматически
          }
        }
        if (lastSendError && !acc) throw lastSendError;
        if (Date.now() < readUntil) {
          await new Promise((r) => setTimeout(r, readUntil - Date.now()));
        }
        if (readFlushTimer) clearTimeout(readFlushTimer);
        if (acc && acc !== flushed) flushTokens(true);
        if (isCurrent()) {
          const durationMs = Date.now() - startedAt;
          const usage: TokenUsage = capturedUsage
            ? withUsageCost(effectiveModel, { ...capturedUsage, durationMs })
            : (() => {
                const estIn = Math.ceil(history.reduce((n, m) => n + m.content.length, 0) / 4);
                const estOut = Math.ceil(acc.length / 4);
                return withUsageCost(effectiveModel, { inputTokens: estIn, outputTokens: estOut, totalTokens: estIn + estOut, durationMs });
              })();
          updateSession(session!.id, (s) => ({ ...s, messages: s.messages.map((m) => (m.id === asstId ? { ...m, usage, model: `${provider.id}/${effectiveModel}` } : m)) }));
        }
        if (!acc && isCurrent()) {
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: '(пустой ответ модели)' } : m)),
          }));
        }
      }
      if (isCurrent()) {
        notifyDone('Onix: ответ готов', `${settings.activeChatModel.provider}/${settings.activeChatModel.model}`);
        pushToast('✅ Ответ готов — кликни, чтобы перейти к чату', 'ok');
      }
    } catch (err: any) {
      // Гонка Stop: если пользователь уже запустил новый запрос, старый молча выходит,
      // не затирая чужой ответ и не гася индикатор нового запроса.
      if (!isCurrent()) return;
      if (controller.signal.aborted) {
        updateSession(session!.id, (s) => ({
          ...s,
          messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: m.content || 'Запрос остановлен.' } : m)),
          updatedAt: Date.now(),
        }));
      } else if (partialText) {
        // Сеть/таймаут оборвал стрим на середине: сохраняем уже принятый текст и честно помечаем обрыв.
        updateSession(session!.id, (s) => ({
          ...s,
          messages: s.messages.map((m) =>
            m.id === asstId ? { ...m, content: `${partialText}\n\n⚠ Ответ прервался (${err?.message || err}). Нажми «Заново», чтобы сгенерировать заново.` } : m
          ),
          updatedAt: Date.now(),
        }));
      } else {
        updateSession(session!.id, (s) => ({
          ...s,
          messages: s.messages.map((m) =>
            m.id === asstId ? { ...m, content: `Ошибка: ${err?.message || err}\n\nПроверьте API-ключ и модель в настройках (можно нажать «Загрузить модели»).` } : m
          ),
          updatedAt: Date.now(),
        }));
      }
    } finally {
      if (isCurrent()) {
        chatRunRef.current = null;
        setEyeReading(null);
        if (isAgentChat) {
          agentChatBusyRef.current = false;
          setAgentChatGenerating(false);
        } else {
          setIsGenerating(false);
        }
      }
    }
  }

  async function handleCompareSend(text: string) {
    const id = uid('cmp');
    const selA = settings.activeChatModel;
    const selB = compareSecond;
    const makeSide = (sel: ModelSelection): CompareSide => ({ modelLabel: `${sel.provider}/${sel.model}`, text: '', loading: true });
    const entry: CompareResult = { id, prompt: text, a: makeSide(selA), b: makeSide(selB) };
    setCompareResults((prev) => [entry, ...prev]);
    const runSide = async (sel: ModelSelection, sideKey: 'a' | 'b') => {
      const provider = settings.providers.find((p) => p.id === sel.provider) || settings.providers[0];
      const started = Date.now();
      let usage: TokenUsage | undefined;
      try {
        if (!providerHasKey(provider)) throw new Error(`Не задан API-ключ для ${provider.name}`);
        const reply = await sendChat({
          provider,
          model: sel.model,
          messages: [{ id: uid('m'), role: 'user', content: text, createdAt: Date.now() }],
          temperature: 0.7,
          reasoningEffort: settings.reasoningEffort,
          stream: false,
          onUsage: (u) => { usage = { ...u, durationMs: Date.now() - started }; },
        });
        const finalUsage = usage ? withUsageCost(sel.model, usage) : withUsageCost(sel.model, { inputTokens: Math.ceil(text.length / 4), outputTokens: Math.ceil(reply.length / 4), totalTokens: Math.ceil(text.length / 4) + Math.ceil(reply.length / 4), durationMs: Date.now() - started });
        setCompareResults((prev) => prev.map((r) => (r.id === id ? { ...r, [sideKey]: { ...r[sideKey], text: reply, usage: finalUsage, loading: false } } : r)));
      } catch (err: any) {
        setCompareResults((prev) => prev.map((r) => (r.id === id ? { ...r, [sideKey]: { ...r[sideKey], loading: false, error: String(err?.message || err) } } : r)));
      }
    };
    await Promise.allSettled([runSide(selA, 'a'), runSide(selB, 'b')]);
    notifyDone('Onix: сравнение готово', 'Обе модели ответили — выбери лучший ответ.');
  }

  function handlePickBest(resultId: string, sideKey: 'a' | 'b') {
    const r = compareResults.find((x) => x.id === resultId);
    if (!r) return;
    const side = sideKey === 'a' ? r.a : r.b;
    if (!side.text) return;
    let session = activeSession;
    if (!session || session.mode !== 'chat') session = ensureSessionForMode('chat');
    const userMsg: Message = { id: uid('m'), role: 'user', content: r.prompt, createdAt: Date.now() };
    const asstMsg: Message = { id: uid('m'), role: 'assistant', content: side.text, createdAt: Date.now(), model: side.modelLabel, usage: side.usage };
    updateSession(session.id, (s) => ({
      ...s,
      title: s.messages.length === 0 ? r.prompt.slice(0, 40) : s.title,
      messages: [...s.messages, userMsg, asstMsg],
      updatedAt: Date.now(),
    }));
    setCompareOn(false);
    setPage('main');
  }

  async function handleEditAndResend(msgId: string, newText: string) {
    const session = activeSession;
    if (!session || session.mode !== 'chat') return;
    const idx = session.messages.findIndex((m) => m.id === msgId);
    if (idx < 0 || !newText.trim()) return;
    const before = session.messages.slice(0, idx);
    updateSession(session.id, (s) => ({ ...s, messages: before, updatedAt: Date.now() }));
    await handleSendChat(newText.trim(), before, undefined);
  }

  async function handleRegenerate(msgId: string) {
    const session = activeSession;
    if (!session || session.mode !== 'chat') return;
    const idx = session.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const beforeAll = session.messages.slice(0, idx);
    const userPrev = [...beforeAll].reverse().find((m) => m.role === 'user');
    if (!userPrev) return;
    const userIdx = beforeAll.findIndex((m) => m.id === userPrev.id);
    const before = beforeAll.slice(0, userIdx);
    updateSession(session.id, (s) => ({ ...s, messages: before, updatedAt: Date.now() }));
    await handleSendChat(userPrev.content, before, userPrev.attachments);
  }

  function stopGenerating() {
    const cur = chatRunRef.current;
    if (!cur) return;
    // Сначала инвалидируем запуск: его catch/finally после этого ничего не тронут.
    chatRunRef.current = null;
    try { cur.controller.abort(); } catch {}
    updateSession(cur.sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === cur.asstId ? { ...m, content: m.content || 'Запрос остановлен.' } : m)),
      updatedAt: Date.now(),
    }));
    setIsGenerating(false);
    agentChatBusyRef.current = false;
    setAgentChatGenerating(false);
  }

  function stopAgentChat() {
    const cur = chatRunRef.current;
    if (!cur) return;
    chatRunRef.current = null;
    try { cur.controller.abort(); } catch {}
    updateSession(cur.sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === cur.asstId ? { ...m, content: m.content || 'Запрос остановлен.' } : m)),
      updatedAt: Date.now(),
    }));
    agentChatBusyRef.current = false;
    setAgentChatGenerating(false);
  }

  // Agent pipeline
  async function handleRunPipeline(taskOverride?: string, kindOverride?: PipelineKind) {
    const task = (taskOverride ?? agentInput).trim();
    if (!task || agentBusyRef.current || agentChatBusyRef.current) return;
    let session = activeSession;
    if (!session || session.mode !== 'agent') session = ensureSessionForMode('agent');

    // OpenCode как есть: в агенте обычное сообщение — обычный чатовый ответ
    // в этой же сессии, без конвейера и без кода. Явный режим Chat — тоже чат.
    {
      const modeForIntent = kindOverride || pipelineMode;
      const intent = classifyTaskIntent(task, modeForIntent);
      if (intent === 'chat') {
        const sess = session!;
        const history = sess.messages;
        setAgentInput('');
        const sent = agentAttachments;
        setAgentAttachments([]);
        setTerminalLines((prev) => [...prev, `> Чат: ${task}`]);
        await handleSendChat(task, history, sent, sess);
        return;
      }
    }

    const userMsg: Message = { id: uid('m'), role: 'user', content: task, createdAt: Date.now() };
    updateSession(session.id, (s) => ({
      ...s,
      title: s.messages.length === 0 ? task.slice(0, 40) : s.title,
      messages: [...s.messages, userMsg],
      updatedAt: Date.now(),
    }));
    setAgentInput('');
    const sentAgentAttachments = agentAttachments;
    setAgentAttachments([]);
    agentBusyRef.current = true;
    setAgentBusy(true);
    const pipelineController = new AbortController();
    pipelineAbortRef.current = pipelineController;
    setTerminalLines((prev) => [...prev, `> Запрос: ${task}`]);

    // Контекст проекта: @файл в задаче -> содержимое файла подмешивается в промпт первого этапа.
    let mentionedContext = '';
    {
      const refs = Array.from(new Set(Array.from(task.matchAll(/@([^\s@]+)/g)).map((m) => m[1].replace(/[,.;)!?]+$/, ''))));
      if (refs.length) {
        const chunks: string[] = [];
        for (const ref of refs) {
          const projFile =
            projectFiles.find((f) => !f.isDir && f.path === ref) ||
            projectFiles.find((f) => !f.isDir && f.path.endsWith('/' + ref)) ||
            projectFiles.find((f) => !f.isDir && f.name === ref);
          const rel = projFile?.path || ref;
          let content = openFiles.find((f) => f.diskPath === rel || f.name === rel)?.content;
          if (!content && projectRoot && window.nexus?.fs) {
            try {
              const rr = await window.nexus.fs.readFile(rel);
              if (rr.ok) content = rr.content;
            } catch {}
          }
          if (content) {
            chunks.push(`### @${rel}\n${String(content).slice(0, 8000)}`);
            setTerminalLines((prev) => [...prev, `[context] Вложен файл проекта: ${rel} (${String(content).length} симв.)`]);
          } else {
            setTerminalLines((prev) => [...prev, `[context] Не нашёл файл по упоминанию @${ref}`]);
          }
        }
        if (chunks.length) {
          mentionedContext = `--- Файлы проекта, упомянутые пользователем (@...) ---\n\n${chunks.join('\n\n')}`;
        }
      }
    }

    const formatterEnabled = pluginHookEnabled(settings.plugins, 'onBeforeWriteFile', 'formatter');
    const detected = detectLanguageAndFile(task);
    const kind = kindOverride || pipelineMode;
    if (kindOverride) setPipelineMode(kindOverride);
    let deferredAutofix = false;

    const placeholderRun: PipelineRun = {
      id: uid('run'),
      sessionId: activeSessionId || activeSession?.id || undefined,
      task,
      language: detected.language,
      fileName: kind === 'plan' ? 'plan.md' : detected.fileName,
      stages: settings.agents.map((a) => ({
        agentKey: a.id || a.role,
        role: a.role,
        label: stageLabelFor(a.role, kind, a.label),
        status: a.enabled ? 'pending' : 'skipped',
        model: a.model,
        provider: a.provider,
        output: '',
      })),
      finalCode: '',
      status: 'running',
      createdAt: Date.now(),
      kind,
    };
    setPipelineRuns((prev) => [placeholderRun, ...prev]);

    try {
      const run = await runPipeline({
        task,
        agents: settings.agents,
        providers: settings.providers,
        shouldFormat: formatterEnabled,
        kind,
        context: mentionedContext || undefined,
        attachments: sentAgentAttachments.length ? sentAgentAttachments : undefined,
        signal: pipelineController.signal,
        autoCheckAgents: settings.autoCheckAgentsBeforeRun ?? true,
        onAgentModelResolved: (key, info) => {
          updateAgent(key, {
            // неудачную модель не сохраняем как основную — только рабочую
            ...(info.status === 'ok' ? { model: info.model } : {}),
            modelStatus: info.status,
            modelStatusMessage: info.message,
            modelCheckedAt: info.checkedAt,
          });
          if (info.status === 'ok') {
            setTerminalLines((prev) => [...prev, `[model] ${key}: доступна модель ${info.provider}/${info.model}.`]);
          }
        },
        onEvent: (e) => {
          if (e.type === 'stage-start' || e.type === 'stage-progress' || e.type === 'stage-done' || e.type === 'stage-error') {
            setPipelineRuns((prev) =>
              prev.map((r) => {
                if (r.id !== placeholderRun.id) return r;
                const stages = r.stages.map((s) => ((s.agentKey || s.role) === (e.stage.agentKey || e.stage.role) ? { ...e.stage } : s));
                // update file name/lang once we know from task on first event (pipeline computes internally; we infer)
                return { ...r, stages };
              })
            );
            if (e.type === 'stage-start') {
              setTerminalLines((prev) => [...prev, `[pipeline] ${e.stage.label} запущен (${e.stage.provider}/${e.stage.model})...`]);
            }
            if (e.type === 'stage-done') {
              setTerminalLines((prev) => [...prev, `[pipeline] ${e.stage.label} завершил работу.${e.stage.notes ? ' (' + e.stage.notes + ')' : ''}`]);
            }
            if (e.type === 'stage-error') {
              setTerminalLines((prev) => [...prev, `[pipeline] ${e.stage.label} ошибка: ${e.stage.notes || 'неизвестно'}`]);
            }
          }
          if (e.type === 'done') {
            // Сохраняем id placeholder-а, чтобы PipelineCard/StageCard не перемонтировались
            // и раскрытые карточки этапов не схлопывались в конце работы.
            setPipelineRuns((prev) => prev.map((r) => (r.id === placeholderRun.id ? { ...e.run, id: placeholderRun.id, sessionId: placeholderRun.sessionId } : r)));
            if (e.run.status === 'cancelled') {
              setTerminalLines((prev) => [...prev, '[cancelled] Конвейер остановлен пользователем. Финальный файл не записан.']);
              const cancelMsg: Message = { id: uid('m'), role: 'assistant', content: '🛑 Конвейер остановлен. Финальный файл не записан.', createdAt: Date.now(), meta: { pipelineRunId: e.run.id } };
              updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, cancelMsg], updatedAt: Date.now() }));
              return;
            }
            const isPlanRun = e.run.kind === 'plan';
            const lang = isPlanRun ? 'markdown' : e.run.language;
            const parsedFiles = !isPlanRun ? parseMultiFileOutput(e.run.finalCode) : null;
            const outFiles = parsedFiles || [{ path: e.run.fileName, content: e.run.finalCode }];
            setOpenFiles((prev) => {
              let next = [...prev];
              for (const of1 of outFiles) {
                const entry = { name: of1.path, content: of1.content, lang: isPlanRun ? 'markdown' : langForPath(of1.path) };
                const idx = next.findIndex((f) => f.name === entry.name);
                if (idx >= 0) next[idx] = { ...next[idx], content: entry.content, lang: entry.lang };
                else next = [...next, entry];
              }
              return next;
            });
            setSelectedFileName(e.run.fileName);
            // Автопочинка по компиляции: если открыта папка проекта — сначала проверяем
            // компиляцию, и только потом (после возможного цикла исправлений) показываем
            // подтверждение записи. Сама запись на диск — только после «Да».
            const willAutofix = !isPlanRun && !!projectRoot && !!window.nexus?.fs;
            if (willAutofix) {
              deferredAutofix = true;
              setTerminalLines((prev) => [...prev, `[autofix] Проверяю компиляцию перед записью на диск (${outFiles.length} файл(ов))...`]);
              return;
            }
            if (window.nexus?.fs) {
              setPendingDiskWrite({ files: outFiles.map((f) => ({ relPath: f.path, content: f.content })) });
              setTerminalLines((prev) => [...prev, `[write] Финальный файл готов: ${e.run.fileName}. Ожидаю подтверждение записи на диск...`]);
            }
            if (isPlanRun) {
              setTerminalLines((prev) => [
                ...prev,
                `[write] План записан в ${e.run.fileName}. Код не изменялся (режим Plan).`,
                `[hint] Для реализации переключись в Build и запусти ту же задачу.`,
                `[done] Планирование завершено.`,
              ]);
            } else {
              const runCmd =
                lang === 'python' ? `python ${e.run.fileName}` :
                lang === 'csharp' ? 'dotnet run' :
                lang === 'html' ? `открой ${e.run.fileName} в браузере` :
                lang === 'javascript' ? `node ${e.run.fileName}` :
                lang === 'typescript' ? `npx tsx ${e.run.fileName}` :
                lang === 'bash' ? `bash ${e.run.fileName}` :
                lang === 'rust' ? `rustc ${e.run.fileName} -o app && ./app` :
                lang === 'go' ? `go run ${e.run.fileName}` :
                lang === 'java' ? `javac ${e.run.fileName} && java ${e.run.fileName.replace(/\.java$/i, '')}` :
                `g++ ${e.run.fileName} -o app && ./app`;
              setTerminalLines((prev) => [
                ...prev,
                `[write] Финальный код записан в ${e.run.fileName} (только после этапа 3).`,
                `[hint] Команда запуска: ${runCmd}`,
                `[done] Конвейер завершён.`,
              ]);
            }

            // add assistant summary message
            const summary = buildPipelineSummary(e.run);
            const asst: Message = { id: uid('m'), role: 'assistant', content: summary, createdAt: Date.now(), meta: { pipelineRunId: e.run.id } };
            updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, asst], updatedAt: Date.now() }));
            notifyDone('Onix: генерация завершена', e.run.fileName);
          }
        },
      });

      // ensure placeholder replaced (in case done event missed)
      setPipelineRuns((prev) => prev.map((r) => (r.id === placeholderRun.id ? { ...run, id: placeholderRun.id, sessionId: placeholderRun.sessionId } : r)));

      // Автопочинка по ошибке компиляции: до 3 попыток Исправлятора с текстом ошибки компилятора.
      if (deferredAutofix && run.status === 'done' && window.nexus?.fs) {
        const fixer = settings.agents.find((a) => a.role === 'fixer');
        let filesNow = parseMultiFileOutput(run.finalCode) || [{ path: run.fileName, content: run.finalCode }];
        let finalRun: PipelineRun = run;
        let autofixUsed = 0;
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (pipelineController.signal.aborted) break;
          const primary =
            filesNow.find((f) => f.path === run.fileName) ||
            filesNow.find((f) => /\.(cpp|c|hpp|py|cs|js|mjs|ts|rs|go|java|sh)$/i.test(f.path)) ||
            filesNow[0];
          if (!primary) break;
          let comp: { ok: boolean; skipped?: boolean; output: string; error?: string };
          try {
            // Компилируем ВСЕ файлы проекта (соседние заголовки/модули на месте),
            // а не только главный файл в изоляции.
            comp = window.nexus.fs.compileFiles
              ? await window.nexus.fs.compileFiles(filesNow, primary.path)
              : await window.nexus.fs.compileSource(primary.path, primary.content);
          } catch (e: any) {
            comp = { ok: false, output: String(e?.message || e) };
          }
          if (comp.skipped) {
            setTerminalLines((prev) => [...prev, `[autofix] Проверка компиляции пропущена для этого типа файлов.`]);
            break;
          }
          let failureText: string | null = null;
          if (comp.ok) {
            // Компиляция прошла — прогоняем тесты проекта, если они обнаружены.
            try {
              const tr = await window.nexus.fs.runTests();
              if (tr.ran) {
                setTerminalLines((prev) => [...prev, `[autofix] Тесты (${tr.command || 'tests'}): ${tr.ok ? 'пройдены ✅' : 'упали ❌'}`]);
                if (!tr.ok) failureText = tr.output || tr.error || 'тесты упали';
              }
            } catch {}
            if (!failureText) {
              setTerminalLines((prev) => [...prev, `[autofix] Компиляция успешна${autofixUsed ? ` после ${autofixUsed} исправлени(й)` : ''}.`]);
              break;
            }
          }
          const errText = (failureText || comp.output || comp.error || 'ошибка компиляции').slice(0, 4000);
          setTerminalLines((prev) => [...prev, `[autofix] Попытка ${attempt}: ошибка компиляции:\n${errText.split('\n').slice(0, 40).join('\n')}`]);
          if (!fixer) break;
          const provider = settings.providers.find((p) => p.id === fixer.provider) || settings.providers[0];
          if (!providerHasKey(provider)) {
            setTerminalLines((prev) => [...prev, `[autofix] Нет API-ключа для Исправлятора (${provider.name}) — дальше не исправляю.`]);
            break;
          }
          let model = fixer.model;
          if (settings.autoCheckAgentsBeforeRun ?? true) {
            try {
              const found = await findAvailableModel(provider, buildModelCandidates(provider, fixer.model, []), { maxAttempts: 5, signal: pipelineController.signal });
              if (found.model) model = found.model;
            } catch {}
          }
          if (pipelineController.signal.aborted) break;
          try {
            const rawFix = await sendChat({
              provider,
              model,
              systemPrompt: fixer.systemPrompt,
              temperature: fixer.temperature,
              messages: [{
                id: uid('m'),
                role: 'user',
                content: `Задача: ${task}\n\nКомпилятор/интерпретатор вернул ошибку:\n${errText}\n\nИсправь код. Верни ПОЛНУЮ исправленную версию: если файлов несколько — в формате === FILE: путь === для каждого файла, если один — обычным блоком кода.\n\nТЕКУЩАЯ ВЕРСИЯ КОДА (после предыдущих исправлений):\n${filesNow.length > 1 ? filesNow.map((f) => `=== FILE: ${f.path} ===\n${f.content}`).join('\n') : filesNow[0]?.content || ''}`,
                createdAt: Date.now(),
              }],
              signal: pipelineController.signal,
            });
            const parsedFix = parseMultiFileOutput(rawFix);
            filesNow = parsedFix || [{ path: primary.path, content: extractCode(rawFix) + '\n' }];
            const joined = parsedFix ? rawFix.trim() : filesNow[0].content;
            finalRun = { ...finalRun, finalCode: joined };
            autofixUsed = attempt;
            setPipelineRuns((prev) => prev.map((r) => (r.id === placeholderRun.id ? { ...finalRun, id: placeholderRun.id, sessionId: placeholderRun.sessionId } : r)));
            setOpenFiles((prev) => {
              const next = [...prev];
              for (const nf of filesNow) {
                const idx = next.findIndex((f) => f.name === nf.path);
                if (idx >= 0) next[idx] = { ...next[idx], content: nf.content };
                else next.push({ name: nf.path, content: nf.content, lang: langForPath(nf.path) });
              }
              return next;
            });
            setTerminalLines((prev) => [...prev, `[autofix] Исправлятор (${provider.name}/${model}) прислал исправление, проверяю снова...`]);
          } catch (e: any) {
            setTerminalLines((prev) => [...prev, `[autofix] Исправление не удалось: ${String(e?.message || e)}`]);
            break;
          }
        }
        if (!pipelineController.signal.aborted) {
          setPendingDiskWrite({ files: filesNow.map((f) => ({ relPath: f.path, content: f.content })) });
          setTerminalLines((prev) => [...prev, `[write] Финальные файлы готовы (${filesNow.map((f) => f.path).join(', ')}). Ожидаю подтверждение записи на диск...`]);
          const summary = buildPipelineSummary(finalRun);
          const asst: Message = { id: uid('m'), role: 'assistant', content: summary, createdAt: Date.now(), meta: { pipelineRunId: finalRun.id } };
          updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, asst], updatedAt: Date.now() }));
          notifyDone('Onix: генерация завершена', `${finalRun.fileName}${autofixUsed ? ` (автопочинка: ${autofixUsed} попыт.)` : ''}`);
        }
      }
    } catch (err: any) {
      setTerminalLines((prev) => [...prev, `[error] ${err?.message || err}`]);
      const errMsg: Message = { id: uid('m'), role: 'assistant', content: `Ошибка конвейера: ${err?.message || err}`, createdAt: Date.now() };
      updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, errMsg], updatedAt: Date.now() }));
    } finally {
      if (pipelineAbortRef.current === pipelineController) pipelineAbortRef.current = null;
      agentBusyRef.current = false;
      setAgentBusy(false);
    }
  }

  async function handleImplementPlan(run: PipelineRun) {
    setPipelineMode('build');
    setMode('agent');
    setPage('main');
    const text = `${run.task}\n\n# Утверждённый план (режим Plan)\n${run.finalCode}`;
    setAgentInput('');
    setTerminalLines((prev) => [...prev, '[plan] Запускаю реализацию утверждённого плана в режиме Build...']);
    await handleRunPipeline(text, 'build');
  }

  function stopPipeline() {
    stopAgentChat();
    try { pipelineAbortRef.current?.abort(); } catch {}
    setTerminalLines((prev) => [...prev, '[cancelled] Нажата кнопка «Остановить» — прерываем запросы конвейера...']);
  }

  async function handleFilesDropped(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    const images = list.filter((f) => f.type.startsWith('image/'));
    let texts = '';
    for (const f of list) {
      if (f.type.startsWith('image/') || f.size > 512 * 1024) continue;
      try { texts += `\n\n--- файл: ${f.name} ---\n${(await f.text()).slice(0, 8000)}`; } catch {}
    }
    if (mode === 'chat') {
      if (images.length) {
        const atts = await filesToAttachments(images);
        if (atts.length) setChatAttachments((prev) => [...prev, ...atts].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
      }
      if (texts) setInput((prev) => prev + texts);
    } else {
      if (images.length) {
        const atts = await filesToAttachments(images);
        if (atts.length) setAgentAttachments((prev) => [...prev, ...atts].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
      }
      if (texts) setAgentInput((prev) => prev + texts);
    }
  }

  async function handleCheckUpdates() {
    setDevLaunchFailed(false);
    try {
      if (!window.nexus?.update?.check) {
        pushToast('Проверка обновлений доступна только в desktop-версии Onix.', 'err');
        return;
      }
      const betaEnabled = settings.plugins.some((p) => p.id === 'beta-updates' && p.enabled);
      // Сразу показываем «проверяем», даже если IPC отвечает мгновенно (dev).
      setUpdateInfo((prev) => ({
        status: 'checking',
        channel: prev?.channel || 'dev',
        currentVersion: prev?.currentVersion || appVersion,
        latestVersion: prev?.latestVersion ?? null,
        progress: 0,
        message: 'Проверяем обновления...',
      }));
      const s = await window.nexus?.update?.check({ allowPrerelease: betaEnabled });
      setLastUpdateCheckAt(Date.now());
      if (s) {
        setUpdateInfo(s);
        if (s.status === 'not-available') {
          pushToast(`Обновлений нет — установлена последняя версия v${s.currentVersion || appVersion}.`, 'info');
        } else if (s.status === 'error') {
          pushToast(`Ошибка проверки обновлений: ${s.message || 'неизвестная ошибка'}`, 'err');
        } else if (s.status === 'available') {
          pushToast(`Доступно обновление v${s.latestVersion || ''}`, 'ok');
        }
      } else {
        pushToast('Проверка обновлений не вернула результат. Если приложение давно запущено — перезапусти его и попробуй ещё раз.', 'err');
      }
    } catch (e: any) {
      pushToast(`Ошибка проверки обновлений: ${String(e?.message || e)}`, 'err');
    }
  }

  async function handleUpdatePillClick() {
    if (!updateInfo) {
      await handleCheckUpdates();
      return;
    }
    try {
      if (updateInfo.channel === 'dev') {
        setDevLaunchFailed(false);
        const ok = await window.nexus?.update?.runDevScript();
        if (!ok) setDevLaunchFailed(true);
        return;
      }
      if (updateInfo.status === 'available') {
        const s = await window.nexus?.update?.download();
        if (s) setUpdateInfo(s);
      } else if (updateInfo.status === 'downloaded') {
        await window.nexus?.update?.install();
      } else if (updateInfo.status !== 'checking' && updateInfo.status !== 'downloading') {
        await handleCheckUpdates();
      }
    } catch (e: any) {
      pushToast(`Ошибка обновления: ${String(e?.message || e)}`, 'err');
    }
  }

  function buildPipelineSummary(run: PipelineRun): string {
    const isPlanRun = run.kind === 'plan';
    const lines: string[] = [];
    lines.push(isPlanRun ? `### 📐 План готов: ${run.fileName}` : run.status === 'error' ? `### ⚠️ Конвейер завершён с ошибкой: ${run.fileName}` : `### Конвейер завершён: ${run.fileName}`);
    lines.push(`Задача: ${run.task}`);
    lines.push('');
    for (const s of run.stages) {
      const icon = s.status === 'done' ? '✅' : s.status === 'error' ? '⚠️' : s.status === 'skipped' ? '⏭️' : '⏳';
      lines.push(`${icon} **${s.label}** — ${s.status}${s.notes ? ` (${s.notes})` : ''}  `);
      lines.push(`Модель: \`${s.provider}/${s.model}\``);
      lines.push('');
    }
    if (isPlanRun) {
      lines.push(`План записан в файл **${run.fileName}** (см. вкладку справа). Код не изменялся — для реализации переключись в Build.`);
      lines.push('');
      lines.push(run.finalCode.trim());
    } else {
      lines.push(`Финальный код записан в файл **${run.fileName}** (см. вкладку справа).`);
      lines.push('');
      lines.push('```' + (run.language === 'python' ? 'python' : run.language === 'csharp' ? 'csharp' : 'cpp'));
      lines.push(run.finalCode.trim());
      lines.push('```');
    }
    return lines.join('\n');
  }

  // Settings handlers
  function updateProvider(id: ProviderId, patch: Partial<ProviderConfig>) {
    setSettings((prev) => ({
      ...prev,
      providers: prev.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }

  async function handleTestProvider(p: ProviderConfig) {
    const model = settings.activeChatModel.provider === p.id ? settings.activeChatModel.model : (p.models[0] || '');
    setTestStatus((s) => ({ ...s, [p.id]: { loading: true } }));
    try {
      const res = await testProvider(p, model);
      setTestStatus((s) => ({ ...s, [p.id]: { ok: true, msg: `Ок (${model}): ${res.slice(0, 60)}` } }));
    } catch (e: any) {
      setTestStatus((s) => ({ ...s, [p.id]: { ok: false, msg: `(${model}) ${e?.message || 'Ошибка'}` } }));
    }
  }

  async function handleLoadModels(p: ProviderConfig) {
    setModelsStatus((s) => ({ ...s, [p.id]: { loading: true } }));
    try {
      const models = await listModels(p);
      updateProvider(p.id, { models: Array.from(new Set([...(p.models || []), ...models])) });
      setModelsStatus((s) => ({ ...s, [p.id]: { ok: true, msg: `Загружено моделей: ${models.length}. Выбери нужную в списке сверху.` } }));
    } catch (e: any) {
      setModelsStatus((s) => ({ ...s, [p.id]: { ok: false, msg: e?.message || 'Ошибка загрузки моделей' } }));
    }
  }

  function agentKeyOf(a: AgentProfile): string {
    return a.id || a.role;
  }

  function updateAgent(key: string, patch: Partial<AgentProfile>) {
    setSettings((prev) => ({
      ...prev,
      agents: prev.agents.map((a) => (agentKeyOf(a) === key ? { ...a, ...patch } : a)),
    }));
  }

  function handleAddAgent(agent: AgentProfile) {
    setSettings((prev) => ({ ...prev, agents: [...prev.agents, agent] }));
  }

  function handleAddAgents(list: AgentProfile[]): number {
    let added = 0;
    setSettings((prev) => {
      const existing = new Set(prev.agents.map((a) => a.id || a.role));
      const fresh = list.filter((a) => a.id && !existing.has(a.id));
      added = fresh.length;
      return fresh.length ? { ...prev, agents: [...prev.agents, ...fresh] } : prev;
    });
    return added;
  }

  // Навык «нейросеть берёт нужных агентов»: по описанию задачи модель сама
  // выбирает подходящих специалистов из каталога и добавляет их в цепочку.
  async function handleAutoPickAgentsForTask(taskText: string): Promise<{ added: string[]; error?: string }> {
    const task = taskText.trim();
    if (!task) return { added: [], error: 'Сначала опиши задачу.' };
    const providers = settings.providers;
    const activeProv = providers.find((p) => p.id === settings.activeChatModel.provider);
    const provider = (activeProv && providerHasKey(activeProv) ? activeProv : providers.find((p) => providerHasKey(p))) || null;
    if (!provider) return { added: [], error: 'Нет провайдера с API-ключом — вставь ключ в Настройках.' };
    const model = provider.id === settings.activeChatModel.provider ? settings.activeChatModel.model : (provider.models[0] || '');
    if (!model) return { added: [], error: `У провайдера ${provider.name} нет моделей.` };
    const catalog = AGENT_PRESETS.map((p) => `${p.slug} — ${p.label}: ${p.description}`).join('\n');
    try {
      const reply = await sendChat({
        provider,
        model,
        systemPrompt: 'Ты — подборщик AI-агентов. По задаче пользователя выбери специалистов из каталога, которые нужны для её выполнения по цепочке. Отвечай ТОЛЬКО JSON-массивом slug-ов из каталога, максимум 5, без пояснений.',
        messages: [{
          id: uid('m'),
          role: 'user',
          content: `Задача: ${task}\n\nКаталог агентов:\n${catalog}\n\nВерни JSON-массив slug-ов выбранных агентов.`,
          createdAt: Date.now(),
        }],
        temperature: 0.2,
        stream: false,
      });
      const text = String(reply || '');
      const picked = pickAgentsFromModelReply(text);
      if (!picked.length) return { added: [], error: 'Нейросеть не выбрала агентов. Попробуй описать задачу подробнее.' };
      const existingIds = new Set(settings.agents.map((a) => a.id || a.role));
      const toAdd = picked.map((p) => presetToAgent(p, provider.id, model));
      const count = handleAddAgents(toAdd);
      const labels = picked.filter((p) => !existingIds.has(`preset-${p.slug}`)).map((p) => p.label);
      if (count === 0) return { added: [], error: 'Выбранные агенты уже добавлены в цепочку.' };
      pushToast(`✨ Нейросеть подобрала агентов: ${labels.join(', ')}`, 'ok');
      return { added: labels };
    } catch (err: any) {
      return { added: [], error: String(err?.message || err || 'Ошибка запроса к модели') };
    }
  }

  function handleDeleteAgent(key: string) {
    setSettings((prev) => {
      if (prev.agents.length <= 1) return prev;
      return { ...prev, agents: prev.agents.filter((a) => agentKeyOf(a) !== key) };
    });
  }

  function updateSettings(patch: Partial<AppSettings>) {
    setSettings((prev) => ({ ...prev, ...patch }));
  }

  interface AutoPickCtx {
    providers: ProviderConfig[];
    agents: AgentProfile[];
    pickedByProvider: Map<ProviderId, string>;
  }

  async function pickAvailableForAgent(key: string, ctx: AutoPickCtx): Promise<string | null> {
    const agent = ctx.agents.find((a) => agentKeyOf(a) === key);
    if (!agent) return null;
    let provider = ctx.providers.find((p) => p.id === agent.provider) || ctx.providers[0];
    if (!provider) return null;

    if (!providerHasKey(provider)) {
      updateAgent(key, {
        modelStatus: 'no_key',
        modelStatusMessage: `Не задан API-ключ для ${provider.name}. Вставь ключ в Настройках.`,
        modelCheckedAt: Date.now(),
      });
      return null;
    }

    updateAgent(key, { modelStatus: 'checking', modelStatusMessage: 'Проверяем доступные модели провайдера...' });

    let refreshed: string[] = [];
    try {
      refreshed = await listModels(provider);
    } catch {
      refreshed = [];
    }
    if (refreshed.length) {
      const mergedModels = Array.from(new Set([...(provider.models || []), ...refreshed]));
      provider = { ...provider, models: mergedModels };
      ctx.providers = ctx.providers.map((p) => (p.id === provider.id ? provider : p));
      updateProvider(provider.id, { models: mergedModels });
    }

    const knownGood: string[] = [];
    const picked = ctx.pickedByProvider.get(provider.id);
    if (picked) knownGood.push(picked);
    ctx.agents
      .filter((a) => a.provider === provider.id && a.modelStatus === 'ok' && a.model)
      .forEach((a) => knownGood.push(a.model));
    const candidates = buildModelCandidates(provider, agent.model, knownGood);

    const found = await findAvailableModel(provider, candidates, { maxAttempts: 6 });
    const checkedAt = Date.now();
    if (found.model) {
      ctx.pickedByProvider.set(provider.id, found.model);
      updateAgent(key, {
        model: found.model,
        modelStatus: 'ok',
        modelCheckedAt: checkedAt,
        modelStatusMessage:
          found.model === agent.model
            ? `Модель ${found.model} доступна.`
            : `Автоподбор: выбрана доступная модель ${found.model}. Проверено: ${summarizeProbeAttempts(found.attempts)}`,
      });
      return found.model;
    }

    const last = found.attempts[found.attempts.length - 1];
    const status: ModelCheckStatus =
      last?.kind === 'not_found' ? 'not_found' : last?.kind === 'temp_unavailable' ? 'temp_unavailable' : last?.kind === 'auth' ? 'auth' : last?.kind === 'no_key' ? 'no_key' : 'error';
    updateAgent(key, {
      modelStatus: status,
      modelCheckedAt: checkedAt,
      modelStatusMessage: `Рабочая модель не найдена. Проверено: ${summarizeProbeAttempts(found.attempts)}`,
    });
    return null;
  }

  async function handleAutoPickAgent(key: string) {
    setAutoPicking((s) => ({ ...s, [key]: true }));
    try {
      await pickAvailableForAgent(key, {
        providers: [...settings.providers],
        agents: settings.agents,
        pickedByProvider: new Map(),
      });
    } finally {
      setAutoPicking((s) => ({ ...s, [key]: false }));
    }
  }

  async function handleAutoPickAll() {
    setAutoPicking((s) => ({ ...s, __all: true }));
    try {
      const ctx: AutoPickCtx = {
        providers: [...settings.providers],
        agents: settings.agents,
        pickedByProvider: new Map(),
      };
      for (const agent of settings.agents) {
        const key = agentKeyOf(agent);
        setAutoPicking((s) => ({ ...s, [key]: true }));
        try {
          await pickAvailableForAgent(key, ctx);
        } finally {
          setAutoPicking((s) => ({ ...s, [key]: false }));
        }
      }
    } finally {
      setAutoPicking((s) => ({ ...s, __all: false }));
    }
  }

  async function togglePlugin(id: string) {
    const current = settings.plugins.find((p) => p.id === id);
    if (!current) return;
    if (!current.enabled && current.format === 'opencode-js' && current.path && window.nexus?.plugins?.load) {
      try {
        const loaded = await window.nexus.plugins.load(current.path);
        if (!loaded.ok || !loaded.manifest) {
          pushToast(`Не удалось загрузить JS-плагин: ${loaded.error || 'неизвестная ошибка'}`, 'err');
          return;
        }
        const loadedDef = manifestToPluginDef({ path: current.path, manifest: loaded.manifest }, { source: 'user' });
        setSettings((prev) => ({
          ...prev,
          plugins: prev.plugins.map((p) => p.id === id ? { ...p, ...loadedDef, enabled: true, path: current.path } : p),
        }));
        return;
      } catch (e: any) {
        pushToast(`Не удалось загрузить JS-плагин: ${String(e?.message || e)}`, 'err');
        return;
      }
    }
    setSettings((prev) => ({
      ...prev,
      plugins: prev.plugins.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)),
    }));
  }

  async function refreshInstalledPluginsFromDisk() {
    try {
      const raw = await window.nexus?.plugins?.listInstalled();
      if (!raw) return;
      const defs = raw.map((r) => manifestToPluginDef(r, { source: 'user' }));
      const builtinIds = new Set(DEFAULT_PLUGINS.map((p) => p.id));
      setSettings((prev) => {
        const builtin = prev.plugins.filter((p) => p.builtin || builtinIds.has(p.id));
        const userDefs = defs
          .filter((d) => !builtinIds.has(d.id))
        .map((d) => {
          const previous = prev.plugins.find((x) => x.id === d.id);
          // Код из файловой системы всегда требует явного включения. Для уже
          // подтверждённых плагинов сохраняем прежний выбор пользователя.
          const defaultEnabled = d.format === 'opencode-js' ? false : true;
          return { ...d, enabled: previous?.enabled ?? defaultEnabled };
        });
        return { ...prev, plugins: [...builtin, ...userDefs] };
      });
    } catch {}
  }

  function handleAgentPreset(kind: 'economy' | 'quality' | 'local') {
    const presets: Record<string, Partial<Record<PipelineKind extends never ? never : 'coder' | 'reviewer' | 'fixer', { provider: ProviderId; model: string }>>> = {
      economy: {
        coder: { provider: 'gemini', model: 'gemini-2.5-flash-lite' },
        reviewer: { provider: 'gemini', model: 'gemini-2.5-flash-lite' },
        fixer: { provider: 'gemini', model: 'gemini-2.5-flash-lite' },
      },
      quality: {
        coder: { provider: 'gemini', model: 'gemini-2.5-pro' },
        reviewer: { provider: 'anthropic', model: 'claude-sonnet-4-5' },
        fixer: { provider: 'deepseek', model: 'deepseek-chat' },
      },
      local: {
        coder: { provider: 'ollama', model: 'qwen2.5-coder:7b' },
        reviewer: { provider: 'ollama', model: 'qwen2.5-coder:7b' },
        fixer: { provider: 'ollama', model: 'qwen2.5-coder:7b' },
      },
    };
    const map = presets[kind];
    setSettings((prev) => ({
      ...prev,
      agents: prev.agents.map((a) => {
        const p = (map as Record<string, { provider: ProviderId; model: string }>)[a.role];
        return p ? { ...a, provider: p.provider, model: p.model, enabled: true, modelStatus: 'unknown' as const, modelStatusMessage: undefined, modelCheckedAt: undefined } : a;
      }),
    }));
  }

  async function handleRemovePlugin(id: string): Promise<string | null> {
    try {
      const r = await window.nexus?.plugins?.remove(id);
      if (r && !r.ok) return r.error || 'Не удалось удалить плагин';
    } catch (e: any) {
      return String(e?.message || e);
    }
    setSettings((prev) => ({ ...prev, plugins: prev.plugins.filter((p) => p.id !== id) }));
    return null;
  }

  async function handleUpdatePlugin(plugin: PluginDef): Promise<string | null> {
    if (!plugin.sourcePath) return 'Неизвестна исходная папка плагина. Установи его заново через поиск.';
    try {
      const r = await window.nexus?.plugins?.updateFrom(plugin.sourcePath);
      if (!r?.ok) return r?.error || 'Не удалось обновить плагин';
      if (r.manifest) {
        handleInstallPlugins([{ ...manifestToPluginDef({ path: r.path || plugin.path || '', manifest: r.manifest }, { source: 'user' }), enabled: plugin.enabled, sourcePath: plugin.sourcePath }]);
      }
      await refreshInstalledPluginsFromDisk();
      return null;
    } catch (e: any) {
      return String(e?.message || e);
    }
  }

  function handleInstallPlugins(defs: PluginDef[]) {
    if (!defs.length) return;
    setSettings((prev) => {
      const next = [...prev.plugins];
      for (const def of defs) {
        const idx = next.findIndex((p) => p.id === def.id);
        if (idx >= 0) next[idx] = { ...next[idx], ...def, enabled: next[idx].enabled };
        else next.push({ ...def, enabled: true });
      }
      return { ...prev, plugins: next };
    });
  }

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

  const showSplash = !hydrated || !versionReady || !splashMinDone;
  const effectiveCollapsed = sidebarCollapsed || zenMode;

  const paletteItems: { id: string; label: string; hint: string; run: () => void }[] = [
    ...sessions.map((s) => ({
      id: 'session-' + s.id,
      label: (s.mode === 'chat' ? '💬 ' : '🛠 ') + (s.title || 'Без названия'),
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
      case 'checking': return '⏳ Проверяется...';
      case 'ok': return `✅ Доступна${t ? ' · ' + t : ''}`;
      case 'not_found': return `❌ Недоступна (404)${t ? ' · ' + t : ''}`;
      case 'temp_unavailable': return `⚠️ Временно недоступна (429/503)${t ? ' · ' + t : ''}`;
      case 'no_key': return '🔑 Нет API-ключа';
      case 'auth': return '🔑 Ключ отклонён (401/403)';
      case 'cancelled': return `🛑 Проверка отменена${t ? ' · ' + t : ''}`;
      case 'error': return `⚠️ Ошибка проверки${t ? ' · ' + t : ''}`;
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
      {dragActive && <div className="drop-overlay">📎 Отпустите файлы, чтобы прикрепить их сюда</div>}
      {showSplash && (
        <div className="splash-overlay">
          <AsciiEyeLoader />
          <div className="splash-title">Onix</div>
          <div className="splash-subtitle">Загрузка…</div>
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
              <span className="dot" /> 🤖 Агент / Код
            </button>
            <button className={`mode-btn ${mode === 'chat' ? 'active' : ''}`} onClick={() => switchMode('chat')}>
              <span className="dot" /> 💬 Чат
            </button>
          </div>
        </div>
        <div id="nexus-topbar-chat-slot" className="topbar-chat-slot" />
        <div className="topbar-right">
          <button className={`icon-btn ${zenMode ? 'active' : ''}`} title="Zen-режим: скрыть панели" onClick={() => setZenMode((v) => !v)} style={{ fontSize: 11, fontWeight: 800 }}>ZEN</button>
          <button className={`icon-btn ${page === 'settings' ? 'active' : ''}`} title="Настройки" onClick={() => setPage(page === 'settings' ? 'main' : 'settings')}>⚙</button>
        </div>
      </div>

      {page === 'main' && !zenMode && (
        <div className="top-sessions-bar">
          <button className="icon-btn top-sessions-icon" title={effectiveCollapsed ? 'Показать панель' : 'Скрыть панель'} onClick={() => { setSidebarCollapsed(v => !v); }}>
            {effectiveCollapsed ? '»' : '☰'}
          </button>
          <button className={`icon-btn top-sessions-icon ${sessionsSearchOpen ? 'active' : ''}`} title="Поиск по сессиям" onClick={() => setSessionsSearchOpen(v => !v)}>🔎</button>
          {sessionsSearchOpen && (
            <input
              className="input top-sessions-search"
              placeholder="🔎 Поиск по сессиям…"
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
                  <span className="top-session-tab-icon">{pinned ? '📌' : mode === 'chat' ? '💬' : '🛠'}</span>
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
                  <button className="top-session-tab-pin" title={pinned ? 'Открепить' : 'Закрепить'} onClick={(e) => { e.stopPropagation(); togglePinSession(s.id); }}>📌</button>
                  <button className="top-session-tab-close" title="Удалить" onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }}>✕</button>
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

      <div className="workspace">
        <aside className={`sidebar ${effectiveCollapsed ? 'collapsed' : ''}`} style={{ width: effectiveCollapsed ? 52 : sidebarWidth, minWidth: effectiveCollapsed ? 52 : sidebarWidth }}>
          <div className="sidebar-header">
            <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
              <button className="icon-btn sidebar-toggle" title={effectiveCollapsed ? 'Показать панель' : 'Скрыть панель'} onClick={() => { setZenMode(false); setSidebarCollapsed(v => !v); }}>
                {effectiveCollapsed ? '»' : '«'}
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
                    <span className="update-pill-icon">⬇</span>
                    <span className="update-pill-text">{updatePillText}</span>
                  </span>
                </button>
                )}
                {phonePluginEnabled && (
                  <button className={`sidebar-link ${page === 'phone' ? 'active' : ''}`} onClick={() => setPage(page === 'phone' ? 'main' : 'phone')}>
                    <span>📱</span> Телефон
                  </button>
                )}
                <button className={`sidebar-link ${page === 'agents' ? 'active' : ''}`} onClick={() => setPage(page === 'agents' ? 'main' : 'agents')}>
                  <span>🤖</span> Агенты <span className="badge">3</span>
                </button>
                <button className={`sidebar-link ${page === 'plugins' ? 'active' : ''}`} onClick={() => setPage(page === 'plugins' ? 'main' : 'plugins')}>
                  <span>🧩</span> Плагины <span className="badge">{settings.plugins.filter(p => p.enabled).length}/{settings.plugins.length}</span>
                </button>
                <button className={`sidebar-link ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage(page === 'settings' ? 'main' : 'settings')}>
                  <span>⚙️</span> Настройки / API-ключи
                </button>
                <div className="sidebar-version">
                  <span title="Установленная версия">Onix v{appVersion}</span>
                  <button className={`sidebar-version-check ${updateInfo?.status === 'checking' ? 'checking' : ''}`} title="Проверить обновления" disabled={updateInfo?.status === 'checking'} onClick={handleCheckUpdates}>↻</button>
                </div>
                {updateInfo && (updateInfo.status === 'not-available' || updateInfo.status === 'error') && (
                  <div className="sidebar-update-status" title={updateInfo.message || ''}>
                    {updateInfo.status === 'not-available'
                      ? `✓ Актуальная версия${lastUpdateCheckAt ? ` · проверено в ${new Date(lastUpdateCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
                      : `⚠ Ошибка проверки${lastUpdateCheckAt ? ` · ${new Date(lastUpdateCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''} — нажми пилюлю выше или ↻ ещё раз`}
                  </div>
                )}
              </div>
            </>
          )}
          {effectiveCollapsed && (
            <div className="sidebar-collapsed-actions">
              {showUpdatePill && (
                <button className="update-pill collapsed-pill" title={updatePillText} onClick={handleUpdatePillClick}>
                  <span className="update-pill-label"><span className="update-pill-icon">⬇</span></span>
                </button>
              )}
              <button className="icon-btn" title="Новый" onClick={newSession}>+</button>
              {phonePluginEnabled && (
                <button className={`icon-btn ${page === 'phone' ? 'active' : ''}`} title="Телефон" onClick={() => setPage(page === 'phone' ? 'main' : 'phone')}>📱</button>
              )}
              <button className={`icon-btn ${page === 'agents' ? 'active' : ''}`} title="Агенты" onClick={() => setPage(page === 'agents' ? 'main' : 'agents')}>🤖</button>
              <button className={`icon-btn ${page === 'plugins' ? 'active' : ''}`} title="Плагины" onClick={() => setPage(page === 'plugins' ? 'main' : 'plugins')}>🧩</button>
              <button className={`icon-btn ${page === 'settings' ? 'active' : ''}`} title="Настройки" onClick={() => setPage(page === 'settings' ? 'main' : 'settings')}>⚙️</button>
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
              isGenerating={isGenerating}
              onStop={stopGenerating}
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
            <div className="modal-title">⌨️ Горячие клавиши</div>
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
            <div className="modal-title">💾 Записать результат в проект на диске?</div>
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
            <div className="modal-title">✨ Что нового в v{getChangelog(appVersion)!.version}</div>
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
