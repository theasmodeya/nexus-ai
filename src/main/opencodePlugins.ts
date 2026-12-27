import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * OpenCode-style code plugins (JS/ESM/CJS modules), v1-compatible subset:
 *
 *   export const Plugin = async ({ directory, worktree }) => ({
 *     command: { review: { description: '...', template: '...' } },
 *     tool: { mytool: { description: '...', execute: async () => 'ok' } },
 *     'chat.message': async (input, output) => { output.parts[0].text = ... },
 *   });
 *
 * or setup-style:
 *
 *   export default { id: 'x', setup(ctx) { ctx.command('hi', { description: '...', template: '...' }) } }
 *
 * or a plain hooks object as default export.
 * TS entry files are not executed (no transpiler in Electron's Node) — use .js/.mjs/.cjs.
 */

export interface CodePluginCommand {
  id: string;
  title: string;
  prompt: string;
  target?: 'agent' | 'chat' | 'any';
  slash?: string;
  description?: string;
}

export interface LoadedCodePlugin {
  id: string;
  name: string;
  description: string;
  version?: string;
  author?: string;
  entry: string;
  commands: CodePluginCommand[];
  tools: string[];
  hooks: string[];
  manifest: Record<string, unknown>;
  error?: string;
}

const ENTRY_NAMES = ['index.js', 'index.cjs', 'index.mjs', 'plugin.js', 'plugin.cjs', 'plugin.mjs', 'server.js', 'server.cjs', 'server.mjs', 'main.js'];

export function findCodeEntry(dirOrFile: string): string | null {
  try {
    const st = fs.statSync(dirOrFile);
    if (st.isFile()) return /\.(js|cjs|mjs)$/i.test(dirOrFile) ? dirOrFile : null;
    if (!st.isDirectory()) return null;
    // package.json "main" (если указывает на JS)
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dirOrFile, 'package.json'), 'utf-8'));
      const main = typeof pkg?.main === 'string' ? pkg.main : '';
      if (main && /\.(js|cjs|mjs)$/i.test(main)) {
        const cand = path.join(dirOrFile, main);
        if (fs.existsSync(cand)) return cand;
      }
    } catch {}
    for (const name of ENTRY_NAMES) {
      const cand = path.join(dirOrFile, name);
      if (fs.existsSync(cand)) return cand;
    }
  } catch {}
  return null;
}

function slugify(s: string): string {
  const out = s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return out || 'plugin';
}

/** Безопасное описание JS-плагина без его исполнения.
 * Поиск плагинов может проходить по Documents/Desktop/Downloads, поэтому
 * discovery не должен импортировать найденный код в main-процесс. */
export function previewCodePlugin(entryOrDir: string): Record<string, unknown> | null {
  const entry = findCodeEntry(entryOrDir);
  if (!entry) return null;
  const isFile = /\.([cm]?js)$/i.test(entry);
  const baseDir = isFile ? path.dirname(entry) : entry;
  const entryBase = isFile ? path.basename(entry).replace(/\.[^.]+$/, '') : '';
  const id = slugify(isFile && entryBase && !['index', 'plugin', 'server', 'main'].includes(entryBase.toLowerCase()) ? entryBase : path.basename(baseDir));
  return {
    id,
    name: id,
    description: `OpenCode-стиль JS-плагин (${path.basename(entry)}). Будет загружен только после явного включения.`,
    format: 'opencode-js',
    permissions: ['code'],
    contributes: { commands: [], tools: [], hooks: [] },
  };
}

const STORAGE_MAX_BYTES = 256 * 1024;
const STORAGE_MAX_KEY_LEN = 200;
const STORAGE_MAX_VALUE_SUM_LEN = 20000;

function storageSizeOk(data: Record<string, unknown>): boolean {
  try {
    if (Object.keys(data).length > 500) return false;
    return JSON.stringify(data).length <= STORAGE_MAX_BYTES;
  } catch {
    return false;
  }
}

const hookRegistry = new Map<string, Map<string, (...args: any[]) => any>>();

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: таймаут ${ms} мс`)), ms);
  });
  // Таймер всегда снимается когда промис уложился — иначе висит до ms после каждого вызова.
  return Promise.race([p, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

interface CommandDefLike {
  description?: unknown;
  title?: unknown;
  template?: unknown;
  prompt?: unknown;
  agent?: unknown;
}

function normalizeCommand(name: string, def: CommandDefLike, pluginId: string): CodePluginCommand {
  const title = typeof def.description === 'string' && def.description.trim() ? def.description.trim()
    : typeof def.title === 'string' && def.title.trim() ? def.title.trim()
    : name;
  const prompt = typeof def.template === 'string' ? def.template
    : typeof def.prompt === 'string' ? def.prompt
    : typeof def.description === 'string' ? def.description
    : '';
  return {
    id: `${pluginId}-${slugify(name)}`,
    title,
    prompt,
    target: def.agent ? 'agent' : 'any',
    slash: name.replace(/^\//, ''),
    description: typeof def.description === 'string' ? def.description : undefined,
  };
}

export async function loadCodePlugin(entryOrDir: string): Promise<LoadedCodePlugin> {
  const entry = findCodeEntry(entryOrDir) || entryOrDir;
  const isFile = /\.([cm]?js)$/i.test(entry);
  const baseDir = isFile ? path.dirname(entry) : entry;
  const entryBase = isFile ? path.basename(entry).replace(/\.[^.]+$/, '') : '';
  const fallbackId = slugify(isFile && entryBase && !['index', 'plugin', 'server', 'main'].includes(entryBase.toLowerCase()) ? entryBase : path.basename(baseDir));
  const commands = new Map<string, CodePluginCommand>();
  const tools = new Map<string, unknown>();
  const hooksFns = new Map<string, (...args: any[]) => any>();
  let declared: { id?: unknown; name?: unknown; description?: unknown; version?: unknown; author?: unknown } = {};
  let error: string | undefined;

  // --- ctx.storage (файл .onix-storage.json рядом с плагином) ---
  const storagePath = path.join(baseDir, '.onix-storage.json');
  let storageData: Record<string, unknown> = {};
  try { storageData = JSON.parse(fs.readFileSync(storagePath, 'utf-8')) || {}; } catch {}
  const saveStorage = () => {
    try {
      // Лимит размера: без него плагин мог раздуть файл до гигабайтов одним set()
      if (!storageSizeOk(storageData)) {
        try { console.warn(`[plugin:${fallbackId}] storage превысил лимит ${STORAGE_MAX_BYTES} байт — запись пропущена`); } catch {}
        return;
      }
      fs.writeFileSync(storagePath, JSON.stringify(storageData), 'utf-8');
    } catch {}
  };

  const ctx: any = {
    plugin: { id: fallbackId },
    project: { id: fallbackId, worktree: process.cwd() },
    directory: process.cwd(),
    worktree: process.cwd(),
    storage: {
      get: (k: string) => storageData[k],
      set: (k: string, v: unknown) => {
        if (typeof k !== 'string' || !k || k.length > STORAGE_MAX_KEY_LEN) return;
        let rendered = '';
        try { rendered = JSON.stringify(v) ?? ''; } catch { return; }
        if (rendered.length > STORAGE_MAX_VALUE_SUM_LEN) return;
        storageData[k] = v;
        saveStorage();
      },
    },
    log: (...args: unknown[]) => { try { console.log(`[plugin:${fallbackId}]`, ...args); } catch {} },
    client: {},
    command: (name: string, def: CommandDefLike) => {
      if (typeof name === 'string' && name && def && typeof def === 'object') {
        const c = normalizeCommand(name, def, fallbackId);
        commands.set(c.id, c);
      }
    },
    tool: (name: string, def: unknown) => { if (typeof name === 'string' && name) tools.set(name, def); },
  };

  try {
    const url = pathToFileURL(entry).href + `?t=${Date.now()}`;
    // Настоящий ESM-импорт: tsc в CJS-режиме превращает import() в require(), который не умеет file:// и ?t=
    const dynamicImport: (u: string) => Promise<any> = new Function('u', 'return import(u)') as any;
    const mod: any = await withTimeout(dynamicImport(url), 8000, 'Импорт плагина');
    const candidates: any[] = [mod.default, mod.Plugin, mod.plugin];
    let hooksObj: any = null;
    for (const cand of candidates) {
      if (!cand) continue;
      if (typeof cand === 'function') {
        hooksObj = await withTimeout(Promise.resolve(cand(ctx)), 5000, 'setup плагина');
        break;
      }
      if (typeof cand === 'object') {
        if (cand.id || cand.name) declared = cand;
        if (typeof cand.setup === 'function') {
          const r = await withTimeout(Promise.resolve(cand.setup(ctx)), 5000, 'setup плагина');
          hooksObj = r && typeof r === 'object' ? r : {};
          break;
        }
        // plain hooks object
        hooksObj = cand;
        break;
      }
    }
    if (!hooksObj) hooksObj = {};

    const declaredId = typeof declared.id === 'string' && declared.id.trim() ? slugify(declared.id.trim()) : fallbackId;
    ctx.plugin.id = declaredId;

    const addCommand = (name: string, def: any) => {
      if (!def || typeof def !== 'object') return;
      const c = normalizeCommand(String(name), def, declaredId);
      if (c.prompt) commands.set(c.id, c);
    };
    if (hooksObj.command && typeof hooksObj.command === 'object') {
      if (Array.isArray(hooksObj.command)) {
        for (const item of hooksObj.command) {
          if (item && typeof item === 'object') addCommand(String(item.name || item.id || item.title || 'cmd'), item);
        }
      } else {
        for (const [name, def] of Object.entries(hooksObj.command)) addCommand(name, def);
      }
    }
    if (hooksObj.tool && typeof hooksObj.tool === 'object') {
      if (Array.isArray(hooksObj.tool)) {
        for (const item of hooksObj.tool) if (item?.name) tools.set(String(item.name), item);
      } else {
        for (const [name, def] of Object.entries(hooksObj.tool)) tools.set(name, def);
      }
    }
    const hookNames: string[] = [];
    for (const [key, val] of Object.entries(hooksObj)) {
      if (key === 'command' || key === 'tool') continue;
      if (typeof val === 'function') { hooksFns.set(key, val as any); hookNames.push(key); }
    }
    // setup-стиль мог зарегистрировать команды через ctx.command с fallbackId — перемаркируем id
    if (declaredId !== fallbackId) {
      for (const c of commands.values()) c.id = `${declaredId}-${slugify(c.slash || c.title)}`;
    }

    hookRegistry.set(declaredId, hooksFns);

    const name = typeof declared.name === 'string' && declared.name.trim() ? declared.name.trim() : declaredId;
    const description = typeof declared.description === 'string' ? declared.description : `OpenCode-стиль JS плагин (${path.basename(entry)})`;
    const manifest: Record<string, unknown> = {
      id: declaredId,
      name,
      description,
      format: 'opencode-js',
      ...(typeof declared.version === 'string' ? { version: declared.version } : {}),
      ...(typeof declared.author === 'string' ? { author: declared.author } : {}),
      permissions: ['code'],
      contributes: {
        commands: [...commands.values()],
        tools: [...tools.keys()],
        hooks: hookNames,
      },
    };
    return {
      id: declaredId,
      name,
      description,
      version: typeof declared.version === 'string' ? declared.version : undefined,
      author: typeof declared.author === 'string' ? declared.author : undefined,
      entry,
      commands: [...commands.values()],
      tools: [...tools.keys()],
      hooks: hookNames,
      manifest,
    };
  } catch (e: any) {
    const msg = String(e?.message || e);
    const hint = msg.includes('@opencode/plugin') || msg.includes('Cannot find package')
      ? ' Плагин импортирует @opencode/plugin, которого в Onix нет: переделайте на v1-стиль — `export default async () => ({ command: {...} })` без импортов.'
      : '';
    error = `Ошибка загрузки OpenCode-плагина: ${msg}.${hint}`;
    hookRegistry.delete(fallbackId);
    const manifest: Record<string, unknown> = {
      id: fallbackId,
      name: fallbackId,
      description: '',
      format: 'opencode-js',
      permissions: ['code'],
      contributes: { commands: [...commands.values()], tools: [...tools.keys()], hooks: [] },
    };
    return { id: fallbackId, name: fallbackId, description: '', entry, commands: [...commands.values()], tools: [...tools.keys()], hooks: [], manifest, error };
  }
}

/**
 * Прогон включённых хуков chat.message: hooks могут мутировать output.parts (v1-стиль)
 * или возвращать строку (простой однострочный хук вида (text) => string).
 */
/** Снять хуки плагина (вызывать при удалении/переустановке, иначе мертвые хуки копятся и продолжают работать после удаления). */
export function unloadCodePlugin(id: string): void {
  try { hookRegistry.delete(String(id || '').trim()); } catch {}
}

export async function runChatMessageHooks(pluginIds: string[], text: string): Promise<{ ok: boolean; text: string; error?: string }> {
  let current = String(text || '').slice(0, 100_000);
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const rawId of pluginIds || []) {
    const id = String(rawId || '').trim();
    if (!id || seen.has(id) || id.length > 200) continue;
    seen.add(id);
    const fn = hookRegistry.get(id)?.get('chat.message');
    if (!fn) continue;
    try {
      if (fn.length >= 2) {
        const output: any = { parts: [{ type: 'text', text: current }] };
        const r: any = await withTimeout(Promise.resolve(fn({ sessionID: undefined, agent: undefined }, output)), 3000, `chat.message (${id})`);
        if (typeof r === 'string') current = r;
        else if (Array.isArray(output.parts)) {
          const joined = output.parts.filter((p: any) => p?.type === 'text' && typeof p.text === 'string').map((p: any) => p.text).join('');
          if (joined) current = joined;
        }
      } else {
        const r: any = await withTimeout(Promise.resolve(fn(current)), 3000, `chat.message (${id})`);
        if (typeof r === 'string') current = r;
      }
    } catch (e: any) {
      errors.push(`${id}: ${e?.message || e}`);
    }
  }
  return { ok: errors.length === 0, text: current, ...(errors.length ? { error: errors.join('; ') } : {}) };
}
