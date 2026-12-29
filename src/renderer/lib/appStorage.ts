import type { AppSettings, ChatSession, TokenUsage } from '../types';
import { DEFAULT_PLUGINS, DEFAULT_SETTINGS, LEGACY_AGENT_PROMPTS } from './defaults';
import { normalizePersistedState } from './stateValidation';

export interface CompareSide {
  modelLabel: string;
  text: string;
  usage?: TokenUsage;
  loading: boolean;
  error?: string;
}

export interface CompareResult {
  id: string;
  prompt: string;
  a: CompareSide;
  b: CompareSide;
}

const STORE_KEY = 'nexus-state-v1';

export function loadLocal(): { settings: Partial<AppSettings>; sessions: ChatSession[]; activeSessionId: string | null } | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    return normalizePersistedState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLocal(state: any) {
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

export async function persistState(state: any) {
  saveLocal(state);
  try {
    await window.nexus?.store.set('state', state);
  } catch {}
}

export async function hydrateState(): Promise<{ settings: Partial<AppSettings>; sessions: ChatSession[]; activeSessionId: string | null } | null> {
  try {
    const fromStore = (await window.nexus?.store.get('state')) as any;
    const valid = normalizePersistedState(fromStore);
    if (valid) return valid;
  } catch {}
  return loadLocal();
}

export function mergeSettings(saved: Partial<AppSettings> | null | undefined): AppSettings {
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

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatTime(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

