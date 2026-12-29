import { type Dispatch, type SetStateAction } from 'react';
import type { PluginDef, AppSettings, ProviderConfig, ProviderId, AgentProfile, PipelineKind, ModelCheckStatus } from '../types';
import { manifestToPluginDef } from './plugins';
import { DEFAULT_PLUGINS, uid } from './defaults';
import { buildModelCandidates, findAvailableModel, providerHasKey, sendChat, summarizeProbeAttempts, testProvider, listModels } from './providers';
import { AGENT_PRESETS, pickAgentsFromModelReply, presetToAgent } from './agentPresets';

type StatusRecord = Record<string, { ok?: boolean; msg?: string; loading?: boolean }>;

export interface SettingsHandlersCtx {
  settings: AppSettings;
  setSettings: Dispatch<SetStateAction<AppSettings>>;
  setTestStatus: Dispatch<SetStateAction<StatusRecord>>;
  setModelsStatus: Dispatch<SetStateAction<StatusRecord>>;
  setAutoPicking: Dispatch<SetStateAction<Record<string, boolean>>>;
  pushToast: (text: string, kind?: 'ok' | 'err' | 'info') => void;
}

export default function useSettingsHandlers(ctx: SettingsHandlersCtx) {
  const { settings, setSettings, setTestStatus, setModelsStatus, setAutoPicking, pushToast } = ctx;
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
  
  
  return { updateProvider, handleTestProvider, handleLoadModels, agentKeyOf, updateAgent, handleAddAgent, handleAddAgents, handleAutoPickAgentsForTask, handleDeleteAgent, updateSettings, pickAvailableForAgent, handleAutoPickAgent, handleAutoPickAll, togglePlugin, refreshInstalledPluginsFromDisk, handleAgentPreset, handleRemovePlugin, handleUpdatePlugin, handleInstallPlugins };
}
