export type Mode = 'chat' | 'agent';

export type ProviderId = 'gemini' | 'openai' | 'openrouter' | 'ollama' | 'anthropic' | 'groq' | 'deepseek' | 'mistral' | 'custom';

/** «Напряжение» нейросети — глубина рассуждения перед ответом (как в OpenCode). */
export type ReasoningEffort = 'default' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** MCP-коннектор (как у Claude/OpenCode): внешний сервер инструментов через stdio или HTTP. */
export interface McpServerConfig {
  id: string;
  name: string;
  enabled: boolean;
  /** stdio: команда локального процесса; http: URL удалённого сервера. */
  transport: 'stdio' | 'http';
  /** Команда (stdio) — например: npx, node, python. Пусто для http. */
  command?: string;
  /** Аргументы команды (stdio). */
  args?: string[];
  /** URL сервера (http). */
  url?: string;
  /** Переменные окружения для stdio-процесса (только имена/значения, секреты лучше держать в env). */
  env?: Record<string, string>;
}

/** Скилл: именованная многошаговая инструкция, вызываемая командой /скилл. */
export interface SkillConfig {
  id: string;
  name: string;
  description: string;
  /** Шаги скилла — каждый шаг это промпт агенту/в чат. */
  steps: string[];
  enabled: boolean;
}

/** Подключённый телефон (сессия устройства, как в Telegram). */
export interface PhoneDeviceInfo {
  id: string;
  name: string;
  platform: string;
  createdAt: number;
  lastSeenAt: number;
}

export interface PhoneStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  code: string;
  codeExpiresAt: number | null;
  intervalHours: number;
  addresses: { label: string; url: string }[];
  devices: PhoneDeviceInfo[];
}

export interface Attachment {
  id: string;
  kind: 'image';
  name: string;
  mime: string;
  dataUrl: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd?: number;
  durationMs?: number;
}

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  apiKey: string;
  baseUrl: string;
  enabled: boolean;
  models: string[];
}

export interface ModelSelection {
  provider: ProviderId;
  model: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: number;
  model?: string;
  attachments?: Attachment[];
  usage?: TokenUsage;
  meta?: { pipelineStage?: PipelineStageName; pipelineRunId?: string };
}

export interface ChatSession {
  id: string;
  title: string;
  mode: Mode;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
}

export type PipelineStageName = 'coder' | 'reviewer' | 'fixer' | 'custom';

export type ModelCheckStatus = 'unknown' | 'checking' | 'ok' | 'not_found' | 'temp_unavailable' | 'auth' | 'no_key' | 'cancelled' | 'error';

export interface AgentProfile {
  /** Уникальный id пользовательского агента (у встроенных отсутствует — ключ = role). */
  id?: string;
  role: PipelineStageName;
  label: string;
  description: string;
  provider: ProviderId;
  model: string;
  temperature: number;
  systemPrompt: string;
  enabled: boolean;
  modelStatus?: ModelCheckStatus;
  modelStatusMessage?: string;
  modelCheckedAt?: number;
}

export interface PipelineStageResult {
  /** Ключ агента (id || role) — отличает этапы с одинаковым базовым role. */
  agentKey?: string;
  role: PipelineStageName;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped' | 'cancelled';
  model: string;
  provider: ProviderId;
  inputSummary?: string;
  output: string;
  notes?: string;
  usage?: TokenUsage;
  startedAt?: number;
  finishedAt?: number;
}

export type PipelineKind = 'chat' | 'build' | 'plan';

export interface PipelineRun {
  id: string;
  /** Сессия-владелец прогона: каждый чат показывает только свои прогоны, в новом чате список пуст. */
  sessionId?: string;
  task: string;
  language: LanguageId;
  fileName: string;
  stages: PipelineStageResult[];
  finalCode: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  createdAt: number;
  kind?: PipelineKind;
}

export type LanguageId = 'cpp' | 'csharp' | 'python' | 'html' | 'javascript' | 'typescript' | 'bash' | 'rust' | 'go' | 'java';

export interface LanguageInfo {
  id: LanguageId;
  name: string;
  ext: string;
  runCommand: string;
  monacoLang: string;
}

export interface PluginCommand {
  id: string;
  title: string;
  prompt: string;
  /** where the command chip is shown; default: agent */
  target?: 'agent' | 'chat' | 'any';
  /** OpenCode-стиль кодовых плагинов: имя для slash-меню `/name` */
  slash?: string;
  description?: string;
}

export interface PluginTemplate {
  title?: string;
  language: LanguageId;
  fileName: string;
  content: string;
}

export interface PluginContributes {
  commands?: PluginCommand[];
  templates?: PluginTemplate[];
  hooks?: string[];
  /** инструменты OpenCode-стиль плагинов (имена tool-хуков) */
  tools?: string[];
}

export type PluginSource = 'builtin' | 'user';

export interface PluginDef {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  builtin: boolean;
  source?: PluginSource;
  version?: string;
  author?: string;
  path?: string;
  permissions?: string[];
  contributes?: PluginContributes;
  /** формат: декларативный plugin.json или OpenCode-стиль JS-модуль */
  format?: 'json' | 'opencode-js';
  error?: string;
  /** исходная папка на диске, откуда плагин был установлен (для кнопки «Обновить») */
  sourcePath?: string;
}

export type UpdateStatus = 'idle' | 'dev' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';

export interface UpdateStateInfo {
  status: UpdateStatus;
  channel: 'packaged' | 'dev';
  currentVersion: string;
  latestVersion: string | null;
  progress: number;
  message: string;
}

export interface ProjectFileEntry {
  path: string;
  name: string;
  isDir: boolean;
}

/** Raw manifest as found on disk (plugin.json). */
export interface PluginManifestRaw {
  id?: string;
  name?: string;
  version?: string;
  description?: string;
  author?: string;
  permissions?: string[];
  contributes?: PluginContributes;
  [key: string]: unknown;
}

export interface DiscoveredPlugin {
  path: string;
  manifest: PluginManifestRaw | null;
  error?: string;
}

export interface InstalledPluginRaw {
  path: string;
  manifest: PluginManifestRaw | null;
  error?: string;
}

export interface VirtualFile {
  name: string;
  language: LanguageId;
  content: string;
}

export interface AppSettings {
  providers: ProviderConfig[];
  agents: AgentProfile[];
  plugins: PluginDef[];
  /** MCP-коннекторы (внешние серверы инструментов): по умолчанию выключены. */
  mcpServers?: McpServerConfig[];
  /** Скиллы (переиспользуемые инструкции/мульти-промпты): вызываются как /скилл. */
  skills?: SkillConfig[];
  activeChatModel: ModelSelection;
  /** Выбранное «напряжение» нейросети для обычного чата. */
  reasoningEffort?: ReasoningEffort;
  theme: 'dark' | 'light';
  accentColor?: string;
  uiDensity?: 'comfortable' | 'compact';
  uiFontSize?: number;
  editorFontSize?: number;
  eyeReadingShortSec?: number;
  eyeReadingLongSec?: number;
  /** Автопроверка/автоподбор доступной модели в обычном чате перед отправкой. */
  chatAutoPickBeforeSend?: boolean;
  compareSecondModel?: ModelSelection;
  chatModelStatus?: ModelCheckStatus;
  chatModelStatusMessage?: string;
  chatModelCheckedAt?: number;
  autoCheckAgentsBeforeRun?: boolean;
  pinnedSessionIds?: string[];
  /** Последняя версия, для которой пользователь уже видел окно «Что нового». */
  lastSeenVersion?: string;
}

export interface OnixStoreShape {
  settings: AppSettings;
  sessions: ChatSession[];
  activeSessionId: string | null;
}

declare global {
  interface Window {
    nexus?: {
      store: {
        get: (key: string) => Promise<unknown>;
        set: (key: string, value: unknown) => Promise<boolean>;
        getAll: () => Promise<Record<string, unknown>>;
      };
      app: {
        version: () => Promise<string>;
        platform: string;
      };
      plugins?: {
        discover: (roots?: string[]) => Promise<DiscoveredPlugin[]>;
        listInstalled: () => Promise<InstalledPluginRaw[]>;
        load: (srcPath: string) => Promise<{ ok: boolean; path?: string; manifest?: PluginManifestRaw | null; error?: string }>;
        install: (srcPath: string) => Promise<{ ok: boolean; path?: string; manifest?: PluginManifestRaw | null; error?: string }>;
        remove: (id: string) => Promise<{ ok: boolean; error?: string }>;
        updateFrom: (srcPath: string) => Promise<{ ok: boolean; path?: string; manifest?: PluginManifestRaw | null; error?: string }>;
        pickFolder: () => Promise<string | null>;
        openUserFolder: () => Promise<boolean>;
        installFromManifestUrl: (url: string, expectedId?: string, allowReplace?: boolean) => Promise<{ ok: boolean; path?: string; manifest?: PluginManifestRaw | null; error?: string }>;
        installBundledExample: (name: string, allowReplace?: boolean) => Promise<{ ok: boolean; path?: string; manifest?: PluginManifestRaw | null; error?: string }>;
        runChatMessageHooks: (ids: string[], text: string) => Promise<{ ok: boolean; text: string; error?: string }>;
        fetchCatalogIndex: (url: string) => Promise<{ ok: boolean; entries?: unknown[]; error?: string }>;
        openExternal: (url: string) => Promise<boolean>;
      };
      phone?: {
        getStatus: () => Promise<PhoneStatus>;
        setEnabled: (enabled: boolean) => Promise<PhoneStatus>;
        setInterval: (hours: number) => Promise<PhoneStatus>;
        rotateCode: () => Promise<PhoneStatus>;
        revokeDevice: (id: string) => Promise<PhoneStatus>;
        revokeAll: () => Promise<PhoneStatus>;
        onChanged: (cb: () => void) => () => void;
      };
      update?: {
        check: (opts?: { allowPrerelease?: boolean }) => Promise<UpdateStateInfo>;
        download: () => Promise<UpdateStateInfo>;
        install: () => Promise<boolean>;
        runDevScript: () => Promise<boolean>;
        getState: () => Promise<UpdateStateInfo>;
        onState: (cb: (state: UpdateStateInfo) => void) => () => void;
      };
      fs?: {
        openDefaultProject: () => Promise<{ root: string; files: ProjectFileEntry[] } | any>;
        pickProject: () => Promise<{ root: string; files: ProjectFileEntry[] } | null>;
        listProject: () => Promise<{ root: string; files: ProjectFileEntry[] } | null>;
        readFile: (rel: string) => Promise<{ ok: boolean; path?: string; content?: string; error?: string }>;
        writeFile: (rel: string, content: string, opts?: { backup?: boolean }) => Promise<{ ok: boolean; path?: string; backupPath?: string; error?: string }>;
        runFile: (rel: string, input: string) => Promise<{ ok: boolean; output: string; error?: string }>;
        compileSource: (rel: string, content: string) => Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }>;
        compileFiles: (files: { path: string; content: string }[], primaryRel: string) => Promise<{ ok: boolean; skipped?: boolean; output: string; error?: string }>;
        runSource: (rel: string, content: string, input: string) => Promise<{ ok: boolean; output: string; error?: string }>;
        rollback: (rel: string, backupRel: string) => Promise<{ ok: boolean; error?: string }>;
        runTests: () => Promise<{ ran: boolean; ok: boolean; command?: string; output: string; error?: string }>;
        gitStatus: () => Promise<{ isRepo: boolean; entries: { path: string; code: string }[] }>;
        gitBranch: () => Promise<{ branch: string | null }>;
        gitDiff: (rel?: string) => Promise<{ ok: boolean; output: string; error?: string }>;
        gitCommit: (message: string) => Promise<{ ok: boolean; output: string; error?: string }>;
        searchProject: (query: string) => Promise<{ ok: boolean; results: { path: string; line: number; text: string }[]; error?: string }>;
      };
    };
  }
}
