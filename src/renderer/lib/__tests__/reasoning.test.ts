import { describe, expect, it } from 'vitest';
import { REASONING_EFFORT_OPTIONS, normalizeReasoningEffort, openAiEffortFor, thinkingBudgetForEffort } from '../reasoning';

describe('reasoning effort («напряжение» нейросети)', () => {
  it('offers the OpenCode levels incl. Default', () => {
    expect(REASONING_EFFORT_OPTIONS.map((o) => o.id)).toEqual(['default', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(REASONING_EFFORT_OPTIONS.map((o) => o.label)).toEqual(['Default', 'Minimal', 'Low', 'Medium', 'High', 'Xhigh', 'Max']);
  });

  it('unknown values fall back to default', () => {
    expect(normalizeReasoningEffort('turbo')).toBe('default');
    expect(normalizeReasoningEffort(undefined)).toBe('default');
    expect(normalizeReasoningEffort(42)).toBe('default');
    expect(normalizeReasoningEffort('high')).toBe('high');
  });

  it('thinking budget grows with effort, default = no thinking param', () => {
    expect(thinkingBudgetForEffort('default')).toBeNull();
    const budgets = (['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const).map((e) => thinkingBudgetForEffort(e)!);
    expect(budgets).toEqual([...budgets].sort((a, b) => a - b));
    expect(Math.min(...budgets)).toBeGreaterThanOrEqual(1024);
  });

  it('openai effort clamps xhigh/max to high, default to null', () => {
    expect(openAiEffortFor('default')).toBeNull();
    expect(openAiEffortFor('minimal')).toBe('minimal');
    expect(openAiEffortFor('xhigh')).toBe('high');
    expect(openAiEffortFor('max')).toBe('high');
  });
});
