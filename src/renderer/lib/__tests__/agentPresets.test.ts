import { describe, expect, it } from 'vitest';
import { AGENT_PRESETS, pickAgentsFromModelReply } from '../agentPresets';

describe('pickAgentsFromModelReply (навык автоподбора агентов)', () => {
  it('parses a plain JSON slug array', () => {
    const picked = pickAgentsFromModelReply('["code-writer","test-generator"]');
    expect(picked.map((p) => p.slug)).toEqual(['code-writer', 'test-generator']);
  });

  it('ignores unknown slugs and non-string entries', () => {
    const picked = pickAgentsFromModelReply('["code-writer", 42, null, "nope"]');
    expect(picked.map((p) => p.slug)).toEqual(['code-writer']);
  });

  it('falls back to slug mentions in prose', () => {
    const picked = pickAgentsFromModelReply('Возьми code-writer и потом bug-fixer');
    expect(picked.map((p) => p.slug)).toEqual(['code-writer', 'bug-fixer']);
  });

  it('caps the result at 5 agents', () => {
    const all = AGENT_PRESETS.slice(0, 8).map((p) => p.slug);
    const picked = pickAgentsFromModelReply(JSON.stringify(all));
    expect(picked.length).toBe(5);
  });

  it('returns empty for a reply without any catalog slug', () => {
    expect(pickAgentsFromModelReply('ничего подходящего нет')).toEqual([]);
    expect(pickAgentsFromModelReply('')).toEqual([]);
  });
});
