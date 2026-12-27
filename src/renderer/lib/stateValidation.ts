import type { AppSettings, Attachment, ChatSession, Message } from '../types';

type PersistedState = {
  settings: Partial<AppSettings>;
  sessions: ChatSession[];
  activeSessionId: string | null;
  [key: string]: unknown;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeMessage(value: unknown): Message | null {
  const raw = record(value);
  if (!raw || (raw.role !== 'user' && raw.role !== 'assistant' && raw.role !== 'system')) return null;
  if (typeof raw.content !== 'string') return null;
  const attachments: Attachment[] = Array.isArray(raw.attachments)
    ? raw.attachments.map((value) => {
        const a = record(value);
        if (!a || a.kind !== 'image' || typeof a.dataUrl !== 'string' || !/^data:image\//i.test(a.dataUrl) || a.dataUrl.length > 3 * 1024 * 1024) return null;
        return {
          id: typeof a.id === 'string' && a.id ? a.id.slice(0, 200) : `restored-att-${Math.random().toString(36).slice(2)}`,
          kind: 'image' as const,
          name: typeof a.name === 'string' ? a.name.slice(0, 300) : 'image',
          mime: typeof a.mime === 'string' && /^image\//i.test(a.mime) ? a.mime.slice(0, 100) : 'image/png',
          dataUrl: a.dataUrl,
        };
      }).filter((a): a is Attachment => !!a).slice(0, 4)
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 200) : `restored-${Math.random().toString(36).slice(2)}`,
    role: raw.role,
    content: raw.content.slice(0, 2_000_000),
    createdAt: finiteOr(raw.createdAt, Date.now()),
    ...(typeof raw.model === 'string' ? { model: raw.model.slice(0, 300) } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(record(raw.usage) ? { usage: raw.usage as Message['usage'] } : {}),
    ...(record(raw.meta) ? { meta: raw.meta as Message['meta'] } : {}),
  };
}

function normalizeSession(value: unknown): ChatSession | null {
  const raw = record(value);
  if (!raw || (raw.mode !== 'chat' && raw.mode !== 'agent')) return null;
  const messages = Array.isArray(raw.messages)
    ? raw.messages.map(normalizeMessage).filter((m): m is Message => !!m).slice(-2000)
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 200) : `restored-session-${Math.random().toString(36).slice(2)}`,
    title: typeof raw.title === 'string' ? raw.title.slice(0, 300) : 'Новый чат',
    mode: raw.mode,
    messages,
    createdAt: finiteOr(raw.createdAt, Date.now()),
    updatedAt: finiteOr(raw.updatedAt, Date.now()),
  };
}

/** Проверяет только внешний persisted-контракт; неизвестные поля сохраняются для миграций. */
export function normalizePersistedState(value: unknown): PersistedState | null {
  const raw = record(value);
  const settings = record(raw?.settings) as Partial<AppSettings> | null;
  if (!raw || !settings) return null;
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions.map(normalizeSession).filter((s): s is ChatSession => !!s)
    : [];
  const active = typeof raw.activeSessionId === 'string' && sessions.some((s) => s.id === raw.activeSessionId)
    ? raw.activeSessionId
    : (sessions[0]?.id || null);
  return { ...raw, settings, sessions, activeSessionId: active };
}
