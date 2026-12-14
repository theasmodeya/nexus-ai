import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS, DEFAULT_SETTINGS, PREFERRED_MODELS } from '../defaults';

describe('default model selection', () => {
  it('chat default model exists in its provider model list', () => {
    const provider = DEFAULT_SETTINGS.providers.find((p) => p.id === DEFAULT_SETTINGS.activeChatModel.provider)!;
    expect(provider).toBeTruthy();
    expect(provider.models).toContain(DEFAULT_SETTINGS.activeChatModel.model);
  });

  it('each agent default model exists in its provider model list', () => {
    for (const agent of DEFAULT_AGENTS) {
      const provider = DEFAULT_SETTINGS.providers.find((p) => p.id === agent.provider)!;
      expect(provider.models).toContain(agent.model);
    }
  });

  it('preferred Gemini model is the stable default, not the speculative one', () => {
    expect(PREFERRED_MODELS.gemini[0]).toBe('gemini-2.5-flash');
    expect(DEFAULT_SETTINGS.activeChatModel.model).toBe('gemini-2.5-flash');
  });
});
