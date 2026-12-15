import { ReasoningEffort } from '../types';

export const REASONING_EFFORT_OPTIONS: { id: ReasoningEffort; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Xhigh' },
  { id: 'max', label: 'Max' },
];

const VALID = new Set<ReasoningEffort>(REASONING_EFFORT_OPTIONS.map((o) => o.id));

export function normalizeReasoningEffort(v: unknown): ReasoningEffort {
  return typeof v === 'string' && VALID.has(v as ReasoningEffort) ? (v as ReasoningEffort) : 'default';
}

/** Бюджет «думания» в токенах (Anthropic thinking / Gemini thinkingBudget). */
export function thinkingBudgetForEffort(effort: ReasoningEffort | undefined): number | null {
  switch (normalizeReasoningEffort(effort)) {
    case 'minimal': return 1024;
    case 'low': return 2048;
    case 'medium': return 4096;
    case 'high': return 8192;
    case 'xhigh': return 16384;
    case 'max': return 32768;
    default: return null;
  }
}

/** Значение для OpenAI-совместимых reasoning-моделей (xhigh/max у части провайдеров нет — клампим в high). */
export function openAiEffortFor(effort: ReasoningEffort | undefined): string | null {
  const normalized = normalizeReasoningEffort(effort);
  switch (normalized) {
    case 'minimal':
    case 'low':
    case 'medium':
    case 'high':
      return normalized;
    case 'xhigh':
    case 'max':
      return 'high';
    default:
      return null;
  }
}
