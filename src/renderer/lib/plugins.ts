import { DiscoveredPlugin, InstalledPluginRaw, PluginCommand, PluginDef, PluginManifestRaw, PluginTemplate } from '../types';

export function manifestToPluginDef(raw: InstalledPluginRaw | DiscoveredPlugin, opts: { source: 'builtin' | 'user'; enabledDefault?: boolean }): PluginDef {
  const m = (raw.manifest || {}) as PluginManifestRaw;
  const fallbackName = raw.path.split(/[\\/]/).filter(Boolean).pop() || 'plugin';
  return {
    id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `broken-${fallbackName}`,
    name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : fallbackName,
    description: typeof m.description === 'string' ? m.description : '',
    enabled: opts.enabledDefault ?? true,
    builtin: opts.source === 'builtin',
    source: opts.source,
    version: typeof m.version === 'string' ? m.version : undefined,
    author: typeof m.author === 'string' ? m.author : undefined,
    path: raw.path,
    permissions: Array.isArray(m.permissions) ? m.permissions.filter((p): p is string => typeof p === 'string') : undefined,
    format: (m as any).format === 'opencode-js' ? 'opencode-js' : 'json',
    contributes: normalizeContributes(m.contributes),
    error: raw.error,
  };
}

export function normalizeContributes(raw: unknown): PluginDef['contributes'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const c: any = raw as any;
  const commands: PluginCommand[] = Array.isArray(c.commands)
    ? c.commands
        .filter((x: any) => x && (typeof x.prompt === 'string' || typeof x.template === 'string' || (typeof x.title === 'string' && typeof x.description === 'string'))
          && (typeof x.title === 'string' || typeof x.description === 'string' || typeof x.name === 'string' || typeof x.slash === 'string'))
        .map((x: any, i: number) => {
          const prompt = typeof x.prompt === 'string' ? x.prompt : typeof x.template === 'string' ? x.template : x.description;
          const slashName = typeof x.slash === 'string' ? x.slash.replace(/^\//, '') : typeof x.name === 'string' ? x.name.replace(/^\//, '') : undefined;
          return {
            id: typeof x.id === 'string' ? x.id : `cmd-${i}`,
            title: typeof x.title === 'string' && x.title.trim() ? x.title : typeof x.description === 'string' ? x.description : slashName || `cmd-${i}`,
            prompt,
            target: x.target === 'chat' || x.target === 'any' ? x.target : 'agent',
            ...(slashName ? { slash: slashName } : {}),
            ...(typeof x.description === 'string' ? { description: x.description } : {}),
          };
        })
    : [];
  const templates: PluginTemplate[] = Array.isArray(c.templates)
    ? c.templates
        .filter((x: any) => x && typeof x.content === 'string' && typeof x.fileName === 'string')
        .map((x: any) => ({
          title: typeof x.title === 'string' ? x.title : undefined,
          language: (['cpp', 'csharp', 'python'].includes(x.language) ? x.language : 'cpp') as PluginTemplate['language'],
          fileName: x.fileName,
          content: String(x.content).slice(0, 20000),
        }))
    : [];
  const hooks: string[] = Array.isArray(c.hooks) ? c.hooks.filter((h: any) => typeof h === 'string') : [];
  const tools: string[] = Array.isArray(c.tools) ? c.tools.filter((t: any) => typeof t === 'string') : [];
  if (!commands.length && !templates.length && !hooks.length && !tools.length) return undefined;
  return { commands, templates, hooks, ...(tools.length ? { tools } : {}) };
}

export function getEnabledPlugins(plugins: PluginDef[]): PluginDef[] {
  return plugins.filter((p) => p.enabled && !p.error);
}

export interface McpServerLike {
  id: string;
  name: string;
  enabled: boolean;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
}

export interface SkillLike {
  id: string;
  name: string;
  description: string;
  steps: string[];
  enabled: boolean;
}

/** Коннекторы (MCP) как команды: /mcps показывает список, включённые — доступны как инструменты. */
export function collectMcpCommands(servers: McpServerLike[] | undefined): { id: string; title: string; prompt: string; slash: string; description: string }[] {
  const list = servers || [];
  const enabled = list.filter((s) => s.enabled);
  const items = enabled.length
    ? enabled.map((s) => `${s.transport === 'http' ? '🌐' : '🔌'} ${s.name} (${s.transport}${s.transport === 'http' && s.url ? ` · ${s.url}` : s.transport === 'stdio' && s.command ? ` · ${s.command} ${(s.args || []).join(' ')}` : ''})`).join('\n')
    : 'нет включённых коннекторов — включи нужный в Настройках → Коннекторы (MCP)';
  return [{
    id: 'mcp-list',
    title: '🔌 Коннекторы (MCP)',
    prompt: `Покажи включённые MCP-коннекторы Onix:\n${items}\n\nОбъясни, какие инструменты даёт каждый коннектор и как их применить к моей задаче.`,
    slash: 'mcps',
    description: 'Список включённых MCP-коннекторов',
  }];
}

/** Скиллы как команды: каждый включённый скилл — /скилл со своими шагами. */
export function collectSkillCommands(skills: SkillLike[] | undefined): { id: string; title: string; prompt: string; slash: string; description: string }[] {
  return (skills || [])
    .filter((s) => s.enabled && Array.isArray(s.steps) && s.steps.length)
    .map((s) => {
      const numSteps = s.steps.map((step, i) => `${i + 1}. ${step}`).join('\n');
      return {
        id: `skill-${s.id}`,
        title: `🧩 ${s.name}`,
        prompt: `Выполни скилл «${s.name}» по шагам:\n${numSteps}\n\nРезультат оформи по шагам и в конце дай финальный итог.`,
        slash: s.id,
        description: s.description || s.name,
      };
    });
}

export function collectPluginCommands(plugins: PluginDef[], target: 'agent' | 'chat'): PluginCommand[] {
  const out: PluginCommand[] = [];
  for (const p of getEnabledPlugins(plugins)) {
    for (const cmd of p.contributes?.commands || []) {
      const t = cmd.target || 'agent';
      if (t === 'any' || t === target) out.push(cmd);
    }
  }
  return out;
}

export function collectPluginTemplates(plugins: PluginDef[]): PluginTemplate[] {
  const out: PluginTemplate[] = [];
  for (const p of getEnabledPlugins(plugins)) {
    for (const t of p.contributes?.templates || []) out.push(t);
  }
  return out;
}

/** Есть ли включённый плагин с нужным хуком (formatter/export/… работают через хуки). */
export function hasPluginHook(plugins: PluginDef[], hook: string): boolean {
  return getEnabledPlugins(plugins).some((p) => (p.contributes?.hooks || []).includes(hook));
}

export function pluginHookEnabled(plugins: PluginDef[], hook: string, legacyId?: string): boolean {
  if (hasPluginHook(plugins, hook)) return true;
  if (legacyId) {
    const legacy = plugins.find((p) => p.id === legacyId);
    if (legacy?.enabled) return true;
  }
  return false;
}
