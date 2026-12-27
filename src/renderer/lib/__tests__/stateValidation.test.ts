import { describe, expect, it } from 'vitest';
import { normalizePersistedState } from '../stateValidation';

describe('normalizePersistedState', () => {
  it('rejects malformed top-level state instead of crashing hydration', () => {
    expect(normalizePersistedState(null)).toBeNull();
    expect(normalizePersistedState({ settings: [], sessions: [] })).toBeNull();
    expect(normalizePersistedState({ settings: {}, sessions: 'broken' })).toMatchObject({ sessions: [], activeSessionId: null });
  });

  it('drops malformed sessions/messages and keeps a valid active session', () => {
    const state = normalizePersistedState({
      settings: { theme: 'dark' },
      activeSessionId: 'ok',
      sessions: [
        { id: 'ok', title: 'Рабочий чат', mode: 'chat', createdAt: 1, updatedAt: 2, messages: [
          { id: 'm1', role: 'user', content: 'hello', createdAt: 1 },
          { role: 'unknown', content: 'drop' },
        ] },
        { id: 'bad', mode: 'unknown', messages: [] },
      ],
    });
    expect(state?.activeSessionId).toBe('ok');
    expect(state?.sessions).toHaveLength(1);
    expect(state?.sessions[0].messages).toHaveLength(1);
  });
});
