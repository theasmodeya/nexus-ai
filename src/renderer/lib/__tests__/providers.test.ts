import { describe, expect, it } from 'vitest';
import { buildModelCandidates, classifyProbeError, extractSSEPayloads, summarizeProbeAttempts } from '../providers';
import type { ModelProbeResult } from '../providers';
import type { ProviderConfig } from '../../types';

const gemini: ProviderConfig = {
  id: 'gemini',
  name: 'Google Gemini',
  apiKey: 'test-key',
  baseUrl: 'https://example.invalid/v1beta',
  enabled: true,
  models: ['custom-model-a', 'custom-model-b'],
};

describe('classifyProbeError', () => {
  it('classifies 404 as not_found', () => {
    expect(classifyProbeError(new Error('Gemini 404: {"error":{"code":404,"status":"NOT_FOUND"}}')).kind).toBe('not_found');
  });

  it('classifies 429 and 503 as temp_unavailable', () => {
    expect(classifyProbeError(new Error('429: quota')).kind).toBe('temp_unavailable');
    expect(classifyProbeError(new Error('503: high demand unavailable')).kind).toBe('temp_unavailable');
  });

  it('classifies auth and no-key errors', () => {
    expect(classifyProbeError(new Error('401: unauthorized api key')).kind).toBe('auth');
    expect(classifyProbeError(new Error('NO_KEY')).kind).toBe('no_key');
  });

  it('classifies timeout and abort', () => {
    expect(classifyProbeError(new Error('Таймаут запроса (30с)')).kind).toBe('temp_unavailable');
    expect(classifyProbeError(new Error('Запрос остановлен.')).kind).toBe('aborted');
  });

  it('classifies unknown errors as error', () => {
    expect(classifyProbeError(new Error('boom')).kind).toBe('error');
  });
});

describe('extractSSEPayloads', () => {
  it('extracts data payloads and skips [DONE] and comments', () => {
    const text = [
      ': keepalive',
      'data: {"choices":[{"delta":{"content":"При"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"вет"}}]}',
      'data: [DONE]',
    ].join('\n');
    expect(extractSSEPayloads(text)).toEqual([
      '{"choices":[{"delta":{"content":"При"}}]}',
      '{"choices":[{"delta":{"content":"вет"}}]}',
    ]);
  });

  it('joins multi-line data payloads within one event', () => {
    const text = [
      'data: {"choices":[{"delta":',
      'data: {"content":"ab"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"cd"}}]}',
      '',
    ].join('\n');
    const payloads = extractSSEPayloads(text);
    expect(payloads).toHaveLength(2);
    expect(JSON.parse(payloads[0]).choices[0].delta.content).toBe('ab');
    expect(JSON.parse(payloads[1]).choices[0].delta.content).toBe('cd');
  });

  it('returns empty array when no data lines', () => {
    expect(extractSSEPayloads('event: message\n\n')).toEqual([]);
  });
});

describe('summarizeProbeAttempts', () => {
  it('summarizes kinds readably', () => {
    const attempts: ModelProbeResult[] = [
      { model: 'a', providerId: 'gemini', ok: false, kind: 'not_found', message: '', checkedAt: 1 },
      { model: 'b', providerId: 'gemini', ok: true, kind: 'ok', message: '', checkedAt: 2 },
    ];
    expect(summarizeProbeAttempts(attempts)).toBe('a: 404 · b: доступна');
  });

  it('handles empty attempts', () => {
    expect(summarizeProbeAttempts([])).toBe('ни одна модель не проверена');
  });
});

describe('buildModelCandidates', () => {
  it('current model first, then known-good, then preferred defaults, deduped', () => {
    const candidates = buildModelCandidates(gemini, 'current-model', ['known-good']);
    expect(candidates[0]).toBe('current-model');
    expect(candidates[1]).toBe('known-good');
    expect(candidates).toContain('gemini-2.5-flash');
    expect(candidates).toContain('custom-model-a');
    expect(new Set(candidates).size).toBe(candidates.length);
  });
});
