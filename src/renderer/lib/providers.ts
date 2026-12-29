import { Message, ProviderConfig, ReasoningEffort, TokenUsage } from '../types';
import { DEFAULT_PROVIDERS, PREFERRED_MODELS } from './defaults';
import { normalizeReasoningEffort, openAiEffortFor, thinkingBudgetForEffort } from './reasoning';

export interface ChatRequest {
  provider: ProviderConfig;
  model: string;
  messages: Message[];
  systemPrompt?: string;
  temperature?: number;
  /** «Напряжение» нейросети (глубина рассуждения). Не поддерживается провайдером — игнорируется. */
  reasoningEffort?: ReasoningEffort;
  stream?: boolean;
  onToken?: (token: string) => void;
  onUsage?: (usage: TokenUsage) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface CallResult {
  text: string;
  /** ответ оборвался по лимиту вывода провайдера (MAX_TOKENS / length / max_tokens) */
  truncated: boolean;
}

// Ориентировочные цены за 1M токенов (input/output, USD) для известных моделей.
// Неизвестная модель -> цена не считается (undefined), токены всё равно показываем.
const PRICE_TABLE: { match: RegExp; input: number; output: number }[] = [
  { match: /gemini-.*flash.*lite|flash-lite/i, input: 0.075, output: 0.3 },
  { match: /gemini-.*flash/i, input: 0.15, output: 0.6 },
  { match: /gemini-.*pro/i, input: 1.25, output: 5 },
  { match: /gpt-4o-mini/i, input: 0.15, output: 0.6 },
  { match: /gpt-4\.1-mini/i, input: 0.4, output: 1.6 },
  { match: /gpt-4\.1\b/i, input: 2, output: 8 },
  { match: /gpt-4o\b/i, input: 2.5, output: 10 },
  { match: /gpt-5/i, input: 1.25, output: 10 },
  { match: /claude.*sonnet/i, input: 3, output: 15 },
  { match: /claude.*haiku/i, input: 1, output: 5 },
  { match: /deepseek/i, input: 0.27, output: 1.1 },
  { match: /mistral-large/i, input: 2, output: 6 },
  { match: /mistral-small/i, input: 0.2, output: 0.6 },
  { match: /codestral/i, input: 0.3, output: 0.9 },
];

export function estimateCost(model: string, usage: { inputTokens: number; outputTokens: number }): number | undefined {
  const row = PRICE_TABLE.find((r) => r.match.test(model));
  if (!row) return undefined;
  return (usage.inputTokens / 1_000_000) * row.input + (usage.outputTokens / 1_000_000) * row.output;
}

export function withUsageCost(model: string, usage: TokenUsage): TokenUsage {
  if (usage.costUsd !== undefined) return usage;
  const cost = estimateCost(model, usage);
  return cost === undefined ? usage : { ...usage, costUsd: cost };
}

function timeoutError(timeoutMs: number): Error {
  return new Error(`Таймаут запроса (${Math.round(timeoutMs / 1000)}с). Проверь интернет/ключ/модель или попробуй снова.`);
}

export function stoppedError(): Error {
  const err = new Error('Запрос остановлен.');
  err.name = 'AbortError';
  return err;
}

export function isReasoningModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  // reasoning-модели (o-series, gpt-5, deepseek-r1, qwq) не принимают параметр temperature
  return /(^|\/)(o[1-9])(\b|-)|gpt-5|deepseek-r1|qwq/.test(m);
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 30000, externalSignal?: AbortSignal): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let data: any = text;
    try { data = text ? JSON.parse(text) : {}; } catch { /* keep text */ }
    if (!res.ok) {
      const msg = typeof data === 'string' ? data : JSON.stringify(data);
      throw new Error(`${res.status}: ${msg.slice(0, 700)}`);
    }
    return data;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      if (externalSignal?.aborted) throw stoppedError();
      throw timeoutError(timeoutMs);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

interface StreamHandle {
  signal: AbortSignal;
  /** снять таймаут на соединение после получения заголовков */
  clearConnectTimer: () => void;
  dispose: () => void;
}

function createStreamController(externalSignal: AbortSignal | undefined, timeoutMs: number): StreamHandle {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    clearConnectTimer: () => clearTimeout(timer),
    dispose: () => {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    },
  };
}

async function fetchForStream(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<{ res: Response; handle: StreamHandle }> {
  const handle = createStreamController(externalSignal, timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: handle.signal });
    handle.clearConnectTimer();
    return { res, handle };
  } catch (err: any) {
    handle.dispose();
    if (err?.name === 'AbortError') {
      if (externalSignal?.aborted) throw stoppedError();
      throw timeoutError(timeoutMs);
    }
    throw err;
  }
}

/** Чистый парсер SSE-строк: возвращает payload-ы после `data:` (без [DONE]).
 *  Несколько строк data: внутри одного события склеиваются через \n (по спецификации SSE). */
export function extractSSEPayloads(text: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (!current.length) return;
    const payload = current.join('\n').trim();
    if (payload && payload !== '[DONE]') out.push(payload);
    current = [];
  };
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.startsWith('data:')) {
      const piece = rawLine.slice(5).trimStart();
      if (piece.trim() === '[DONE]') {
        flush();
        continue;
      }
      current.push(piece);
    } else if (rawLine.trim() === '') {
      flush();
    }
    // прочие строки события (event:, id:, комментарии) игнорируем, событие не рвём
  }
  flush();
  return out;
}

export async function readSSE(
  res: Response,
  pick: (json: any) => string,
  onToken: (t: string) => void,
  opts?: { signal?: AbortSignal; idleTimeoutMs?: number }
): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  // Простой между токенами: думающие модели могут молчать дольше минуты.
  const idleTimeoutMs = opts?.idleTimeoutMs ?? 120000;
  let buffer = '';
  let full = '';
  const handlePayload = (payload: string) => {
    try {
      const json = JSON.parse(payload);
      const token = pick(json);
      if (token) {
        full += token;
        onToken(token);
      }
    } catch {
      // ignore partial / non-json payloads
    }
  };
  try {
    while (true) {
      if (opts?.signal?.aborted) throw stoppedError();
      let result: ReadableStreamReadResult<Uint8Array>;
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            idleTimer = setTimeout(() => reject(timeoutError(idleTimeoutMs)), idleTimeoutMs);
          }),
        ]);
      } catch (err: any) {
        if (idleTimer) clearTimeout(idleTimer);
        if (err?.name === 'AbortError' && opts?.signal?.aborted) throw stoppedError();
        throw err;
      }
      if (idleTimer) clearTimeout(idleTimer);
      const { value, done } = result;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const payload of extractSSEPayloads(lines.join('\n'))) handlePayload(payload);
    }
    // Хвост потока: сервер мог закрыть соединение без финального перевода строки —
    // недописанную последнюю строку тоже парсим, иначе теряем последние токены.
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const payload of extractSSEPayloads(buffer)) handlePayload(payload);
    }
    return full || '(пустой ответ)';
  } catch (err: any) {
    if (err?.name === 'AbortError') throw stoppedError();
    throw err;
  } finally {
    try { await reader.cancel(); } catch { /* ignore */ }
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}

function toOpenAIMessages(messages: Message[], systemPrompt?: string) {
  const arr: { role: string; content: any }[] = [];
  if (systemPrompt) arr.push({ role: 'system', content: systemPrompt });
  for (const m of messages) {
    if (m.role === 'system') continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (m.attachments?.length && role === 'user') {
      const content: any[] = [{ type: 'text', text: m.content }];
      for (const att of m.attachments) {
        content.push({ type: 'image_url', image_url: { url: att.dataUrl } });
      }
      arr.push({ role, content });
    } else {
      arr.push({ role, content: m.content });
    }
  }
  return arr;
}

async function callGemini(req: ChatRequest): Promise<CallResult> {
  const { provider, model, messages, systemPrompt, temperature = 0.7, stream, onToken, onUsage, signal, timeoutMs = 60000 } = req;
  if (!provider.apiKey) throw new Error('NO_KEY');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const parts: any[] = [{ text: m.content }];
      for (const att of m.attachments || []) {
        const base64 = att.dataUrl.includes(',') ? att.dataUrl.split(',').slice(1).join(',') : att.dataUrl;
        parts.push({ inlineData: { mimeType: att.mime, data: base64 } });
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });
  const body: any = {
    contents,
    generationConfig: { temperature, maxOutputTokens: 16384 },
  };
  // «Напряжение»: thinkingBudget имеет смысл только у моделей с мышлением (Gemini 2.5+).
  const geminiBudget = thinkingBudgetForEffort(normalizeReasoningEffort(req.reasoningEffort));
  if (geminiBudget !== null && /gemini-(2\.5|3)/.test(model.toLowerCase())) {
    body.generationConfig.thinkingConfig = { thinkingBudget: geminiBudget };
  }
  if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };

  if (stream && onToken) {
    const url = `${provider.baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(provider.apiKey)}`;
    const { res, handle } = await fetchForStream(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs, signal);
    try {
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${await safeText(res)}`);
      let finishReason = '';
      let blockReason = '';
      let usageMeta: any = null;
      const full = await readSSE(res, (json) => {
        if (json?.candidates?.[0]?.finishReason) finishReason = String(json.candidates[0].finishReason);
        if (json?.promptFeedback?.blockReason) blockReason = String(json.promptFeedback.blockReason);
        if (json?.usageMetadata) usageMeta = json.usageMetadata;
        const t = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
        return t;
      }, onToken, { signal });
      if ((!full || full === '(пустой ответ)') && blockReason) {
        throw new Error(`Gemini заблокировал ответ (причина: ${blockReason}).`);
      }
      if ((!full || full === '(пустой ответ)') && finishReason) {
        throw new Error(`Gemini завершил генерацию без текста (finishReason: ${finishReason}).`);
      }
      if (onUsage && usageMeta) {
        onUsage(withUsageCost(model, {
          inputTokens: Number(usageMeta.promptTokenCount || 0),
          outputTokens: Number(usageMeta.candidatesTokenCount || 0),
          totalTokens: Number(usageMeta.totalTokenCount || 0),
        }));
      }
      return { text: full, truncated: finishReason === 'MAX_TOKENS' };
    } finally {
      handle.dispose();
    }
  }

  const url = `${provider.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;
  const data = await fetchJsonWithTimeout(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs, signal);
  if (onUsage && data?.usageMetadata) {
    onUsage(withUsageCost(model, {
      inputTokens: Number(data.usageMetadata.promptTokenCount || 0),
      outputTokens: Number(data.usageMetadata.candidatesTokenCount || 0),
      totalTokens: Number(data.usageMetadata.totalTokenCount || 0),
    }));
  }
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
  if (!text) {
    const block = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
    if (block) throw new Error(`Gemini не вернул текст (причина: ${block}).`);
    return { text: '(пустой ответ)', truncated: false };
  }
  if (onToken) onToken(text);
  return { text, truncated: String(data?.candidates?.[0]?.finishReason || '') === 'MAX_TOKENS' };
}

async function callAnthropic(req: ChatRequest): Promise<CallResult> {
  const { provider, model, messages, systemPrompt, temperature = 0.7, stream, onToken, onUsage, signal, timeoutMs = 60000 } = req;
  if (!provider.apiKey) throw new Error('NO_KEY');
  const base = provider.baseUrl.replace(/\/$/, '');
  const url = `${base}/messages`;
  const anthropicMessages = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      if (m.attachments?.length && m.role === 'user') {
        const content: any[] = [];
        for (const att of m.attachments) {
          const base64 = att.dataUrl.includes(',') ? att.dataUrl.split(',').slice(1).join(',') : att.dataUrl;
          content.push({ type: 'image', source: { type: 'base64', media_type: att.mime, data: base64 } });
        }
        content.push({ type: 'text', text: m.content });
        return { role: 'user', content };
      }
      return { role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content };
    });
  // «Напряжение»: extended thinking с бюджетом (max_tokens обязан быть больше бюджета).
  const anthropicBudget = thinkingBudgetForEffort(normalizeReasoningEffort(req.reasoningEffort));
  const body: Record<string, unknown> = {
    model,
    max_tokens: anthropicBudget !== null ? anthropicBudget + 16384 : 16384,
    temperature: anthropicBudget !== null || isReasoningModel(model) ? undefined : temperature,
    messages: anthropicMessages,
    ...(systemPrompt ? { system: systemPrompt } : {}),
    ...(anthropicBudget !== null ? { thinking: { type: 'enabled', budget_tokens: anthropicBudget } } : {}),
    stream: !!(stream && onToken),
  };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': provider.apiKey,
    'anthropic-version': '2023-06-01',
  };
  if (stream && onToken) {
    const { res, handle } = await fetchForStream(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs, signal);
    try {
      if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await safeText(res)}`);
      let inputTokens = 0;
      let outputTokens = 0;
      let stopReason = '';
      const full = await readSSE(res, (json) => {
        if (json?.type === 'message_start' && json?.message?.usage) inputTokens = Number(json.message.usage.input_tokens || 0);
        if (json?.type === 'message_delta' && json?.usage) outputTokens = Number(json.usage.output_tokens || 0);
        if (json?.type === 'message_delta' && json?.delta?.stop_reason) stopReason = String(json.delta.stop_reason);
        const delta = json?.delta;
        return delta?.type === 'text_delta' && typeof delta.text === 'string' ? delta.text : '';
      }, onToken, { signal });
      if (onUsage && (inputTokens || outputTokens)) {
        onUsage(withUsageCost(model, { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens }));
      }
      return { text: full, truncated: stopReason === 'max_tokens' };
    } finally {
      handle.dispose();
    }
  }
  const data = await fetchJsonWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs, signal);
  if (onUsage && data?.usage) {
    onUsage(withUsageCost(model, {
      inputTokens: Number(data.usage.input_tokens || 0),
      outputTokens: Number(data.usage.output_tokens || 0),
      totalTokens: Number(data.usage.input_tokens || 0) + Number(data.usage.output_tokens || 0),
    }));
  }
  const text = (data?.content || []).filter((c: any) => c?.type === 'text').map((c: any) => c.text || '').join('') || '(пустой ответ)';
  if (onToken) onToken(text);
  return { text, truncated: String(data?.stop_reason || '') === 'max_tokens' };
}

async function callOpenAICompatible(req: ChatRequest): Promise<CallResult> {
  const { provider, model, messages, systemPrompt, temperature = 0.7, stream, onToken, onUsage, signal, timeoutMs = 60000 } = req;
  const isOllama = provider.id === 'ollama';
  if (!isOllama && !provider.apiKey) throw new Error('NO_KEY');

  const base = provider.baseUrl.replace(/\/$/, '');
  let url = `${base}/v1/chat/completions`;
  if (provider.id === 'openrouter') url = `${base}/chat/completions`;
  if (provider.id === 'openai') url = `${base}/chat/completions`;
  if (provider.id === 'ollama') url = `${base}/v1/chat/completions`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers['Authorization'] = `Bearer ${provider.apiKey}`;
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = 'https://nexus-ai.local';
    headers['X-Title'] = 'Onix';
  }

  const wantStream = !!(stream && onToken);
  // «Напряжение»: reasoning_effort шлём только reasoning-моделям, иначе часть провайдеров даст 400.
  const effort = normalizeReasoningEffort(req.reasoningEffort);
  const openAiEffort = isReasoningModel(model) ? openAiEffortFor(effort) : null;
  const body: Record<string, unknown> = {
    model,
    messages: toOpenAIMessages(messages, systemPrompt),
    // reasoning-модели параметр temperature не принимают (иначе 400)
    ...(isReasoningModel(model) ? {} : { temperature }),
    max_tokens: 16384,
    ...(openAiEffort ? { reasoning_effort: openAiEffort } : {}),
    ...(provider.id === 'openrouter' && effort !== 'default' ? { reasoning: { effort: openAiEffort || 'medium' } } : {}),
    stream: wantStream,
    ...(wantStream ? { stream_options: { include_usage: true } } : {}),
  };

  if (wantStream) {
    const { res, handle } = await fetchForStream(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs, signal);
    try {
      if (!res.ok) throw new Error(`${provider.name} ${res.status}: ${await safeText(res)}`);
      let reasoning = '';
      let usageObj: any = null;
      let finishReason = '';
      const full = await readSSE(res, (json) => {
        if (json?.usage) usageObj = json.usage;
        if (json?.choices?.[0]?.finish_reason) finishReason = String(json.choices[0].finish_reason);
        const delta = json?.choices?.[0]?.delta;
        if (typeof delta?.reasoning_content === 'string') reasoning += delta.reasoning_content;
        const c = delta?.content;
        if (typeof c === 'string') return c;
        if (Array.isArray(c)) {
          return c.map((p: any) => (typeof p === 'string' ? p : p?.text || '')).join('');
        }
        return '';
      }, onToken!, { signal });
      if (onUsage && usageObj) {
        onUsage(withUsageCost(model, {
          inputTokens: Number(usageObj.prompt_tokens || 0),
          outputTokens: Number(usageObj.completion_tokens || 0),
          totalTokens: Number(usageObj.total_tokens || 0),
        }));
      }
      // reasoning-only потоки (например DeepSeek R1): content пуст, но ход рассуждения есть
      if ((!full || full === '(пустой ответ)') && reasoning.trim()) {
        onToken!(reasoning);
        return { text: reasoning, truncated: finishReason === 'length' };
      }
      return { text: full, truncated: finishReason === 'length' };
    } finally {
      handle.dispose();
    }
  }

  const data = await fetchJsonWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs, signal);
  if (onUsage && data?.usage) {
    onUsage(withUsageCost(model, {
      inputTokens: Number(data.usage.prompt_tokens || 0),
      outputTokens: Number(data.usage.completion_tokens || 0),
      totalTokens: Number(data.usage.total_tokens || 0),
    }));
  }
  const text = data?.choices?.[0]?.message?.content || data?.message?.content || '(пустой ответ)';
  if (onToken && text) onToken(text);
  return { text, truncated: String(data?.choices?.[0]?.finish_reason || '') === 'length' };
}

async function safeText(res: Response) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const text = await Promise.race([
      res.text(),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => {
          try { void res.body?.cancel(); } catch {}
          resolve('');
        }, 5000);
      }),
    ]);
    return text.slice(0, 600);
  } catch { return ''; }
  finally { if (timer) clearTimeout(timer); }
}

function friendlyProviderError(err: any, providerName: string, model: string): string {
  const msg = String(err?.message || err || '');
  if (msg.includes('NO_KEY')) return `Не задан API-ключ для ${providerName}. Открой Настройки и вставь ключ.`;
  if (msg.includes('Запрос остановлен')) return 'Запрос остановлен пользователем.';
  if (msg.includes('429') || /quota|rate limit|resource_exhausted/i.test(msg)) {
    return `Лимит/квота для ${providerName} по модели "${model}" исчерпана (429). Попробуй другую модель или подожди и повтори. Подробности: ${msg.slice(0, 300)}`;
  }
  if (msg.includes('503') || /high demand|unavailable|overloaded/i.test(msg)) {
    return `Модель "${model}" временно недоступна у ${providerName} (503: высокая нагрузка/сервис занят). Это не проблема ключа. Попробуй позже или выбери другую модель. Подробности: ${msg.slice(0, 300)}`;
  }
  if (msg.includes('401') || msg.includes('403') || /api key|unauthorized|permission denied|PERMISSION_DENIED/i.test(msg)) {
    return `Ключ ${providerName} отклонён или нет доступа (401/403). Проверь ключ и доступ к модели. Подробности: ${msg.slice(0, 300)}`;
  }
  if (msg.includes('404') || /not found|not_found/i.test(msg)) {
    return `Модель "${model}" не найдена/недоступна у ${providerName} (404). Нажми «Загрузить модели» в настройках и выбери модель из доступных. Подробности: ${msg.slice(0, 300)}`;
  }
  if (/таймаут/i.test(msg)) return msg;
  return `${providerName}: ${msg}`;
}

const MAX_CONTINUATIONS = 6;

function callProviderOnce(req: ChatRequest): Promise<CallResult> {
  if (req.provider.id === 'gemini') return callGemini(req);
  if (req.provider.id === 'anthropic') return callAnthropic(req);
  return callOpenAICompatible(req);
}

export async function sendChat(req: ChatRequest): Promise<string> {
  try {
    let messages = req.messages;
    let acc = '';
    let lastText = '';
    let usageSum: TokenUsage | undefined;
    const wrappedOnToken = req.onToken
      ? (t: string) => {
          acc += t;
          req.onToken!(t);
        }
      : undefined;
    const wrappedOnUsage = req.onUsage
      ? (u: TokenUsage) => {
          if (!usageSum) {
            usageSum = { ...u };
          } else {
            usageSum = {
              ...usageSum,
              inputTokens: (usageSum.inputTokens || 0) + (u.inputTokens || 0),
              outputTokens: (usageSum.outputTokens || 0) + (u.outputTokens || 0),
              totalTokens: (usageSum.totalTokens || 0) + (u.totalTokens || 0),
              costUsd: undefined,
            };
          }
          req.onUsage!(withUsageCost(req.model, { ...usageSum }));
        }
      : undefined;

    for (let attempt = 0; attempt <= MAX_CONTINUATIONS; attempt++) {
      const r = await callProviderOnce({ ...req, messages, onToken: wrappedOnToken, onUsage: wrappedOnUsage });
      lastText = r.text;
      if (!req.onToken) acc += r.text;
      if (!r.truncated) return acc || r.text;
      if (attempt >= MAX_CONTINUATIONS) break;
      if (req.signal?.aborted) throw stoppedError();
      // Ответ оборвался по лимиту вывода провайдера: допрашиваем модель продолжить с места обрыва.
      const soFar = acc || r.text;
      messages = [
        ...req.messages,
        { id: `cont-${attempt}-a`, role: 'assistant', content: soFar, createdAt: Date.now() },
        {
          id: `cont-${attempt}-u`,
          role: 'user',
          content: 'Продолжи ответ ровно с того места, где он оборвался. Без повторов уже сказанного, без вступлений и пояснений — сразу с продолжения.',
          createdAt: Date.now(),
        },
      ];
    }
    return acc || lastText;
  } catch (err: any) {
    if (req.signal?.aborted || err?.name === 'AbortError') throw stoppedError();
    throw new Error(friendlyProviderError(err, req.provider.name, req.model));
  }
}

export function providerHasKey(provider: ProviderConfig): boolean {
  if (provider.id === 'ollama') return true; // local, no key
  if (provider.id === 'custom' && /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(provider.baseUrl || '')) return true;
  return !!provider.apiKey && provider.apiKey.trim().length > 5;
}

export async function testProvider(provider: ProviderConfig, model: string): Promise<string> {
  const reply = await sendChat({
    provider,
    model,
    messages: [{ id: 't', role: 'user', content: 'Ответь одним словом: ок', createdAt: Date.now() }],
    temperature: 0,
    stream: false,
  });
  return reply;
}

export async function listModels(provider: ProviderConfig): Promise<string[]> {
  if (provider.id === 'gemini') {
    if (!provider.apiKey) throw new Error('NO_KEY');
    const url = `${provider.baseUrl}/models?key=${encodeURIComponent(provider.apiKey)}`;
    const data = await fetchJsonWithTimeout(url, {}, 20000);
    const models = (data.models || [])
      .filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m: any) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    if (!models.length) throw new Error('Gemini не вернул доступных моделей для этого ключа.');
    return Array.from(new Set(models));
  }

  if (provider.id === 'anthropic') {
    if (!provider.apiKey) throw new Error('NO_KEY');
    const base = provider.baseUrl.replace(/\/$/, '');
    const data = await fetchJsonWithTimeout(`${base}/models`, {
      headers: { 'x-api-key': provider.apiKey, 'anthropic-version': '2023-06-01' },
    }, 20000);
    const models = (data.data || []).map((m: any) => m.id).filter(Boolean);
    if (!models.length) throw new Error('Anthropic не вернул список моделей.');
    return Array.from(new Set(models));
  }

  const base = provider.baseUrl.replace(/\/$/, '');
  let url = '';
  if (provider.id === 'openai') url = `${base}/models`;
  else if (provider.id === 'openrouter') url = `${base}/models`;
  else if (provider.id === 'ollama') url = `${base}/api/tags`;
  else url = `${base}/models`;

  const headers: Record<string, string> = {};
  if (provider.apiKey) headers['Authorization'] = `Bearer ${provider.apiKey}`;

  if (provider.id === 'ollama') {
    const data = await fetchJsonWithTimeout(url, {}, 10000);
    const models = (data.models || []).map((m: any) => m.name || m.model).filter(Boolean);
    if (!models.length) throw new Error('Ollama не вернул моделей. Установите модель: ollama pull llama3.2');
    return Array.from(new Set(models));
  }

  const data = await fetchJsonWithTimeout(url, { headers }, 20000);
  const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const models = list.map((m: any) => m.id || m.name).filter(Boolean);
  if (!models.length) throw new Error(`${provider.name} не вернул список моделей.`);
  return Array.from(new Set(models));
}

// ---------- Автоподбор доступной модели ----------

export type ProbeKind = 'ok' | 'not_found' | 'temp_unavailable' | 'auth' | 'no_key' | 'aborted' | 'error';

export interface ModelProbeResult {
  model: string;
  providerId: ProviderConfig['id'];
  ok: boolean;
  kind: ProbeKind;
  message: string;
  checkedAt: number;
}

export function classifyProbeError(err: any): { kind: ProbeKind; message: string } {
  const msg = String(err?.message || err || 'Ошибка');
  if (/запрос остановлен|aborted/i.test(msg) || err?.name === 'AbortError') return { kind: 'aborted', message: msg };
  if (msg.includes('NO_KEY') || /не задан api-ключ/i.test(msg)) return { kind: 'no_key', message: msg };
  if (msg.includes('404') || /not found|not_found|не найдена/i.test(msg)) return { kind: 'not_found', message: msg };
  if (msg.includes('429') || msg.includes('503') || /quota|rate limit|resource_exhausted|high demand|unavailable|overloaded|таймаут|timeout/i.test(msg)) {
    return { kind: 'temp_unavailable', message: msg };
  }
  if (msg.includes('401') || msg.includes('403') || /api key|unauthorized|permission/i.test(msg)) return { kind: 'auth', message: msg };
  return { kind: 'error', message: msg };
}

const probeCache = new Map<string, { result: ModelProbeResult; expiresAt: number }>();

function probeCacheKey(provider: ProviderConfig, model: string): string {
  const keyTail = (provider.apiKey || '').slice(-6);
  return `${provider.id}:${model}:${keyTail}`;
}

export function getCachedProbe(provider: ProviderConfig, model: string): ModelProbeResult | null {
  const hit = probeCache.get(probeCacheKey(provider, model));
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    probeCache.delete(probeCacheKey(provider, model));
    return null;
  }
  return hit.result;
}

export async function probeModel(provider: ProviderConfig, model: string, opts?: { timeoutMs?: number; useCache?: boolean; signal?: AbortSignal }): Promise<ModelProbeResult> {
  const timeoutMs = opts?.timeoutMs ?? (provider.id === 'ollama' ? 15000 : 25000);
  if (opts?.signal?.aborted) {
    return { model, providerId: provider.id, ok: false, kind: 'aborted', message: 'Запрос остановлен.', checkedAt: Date.now() };
  }
  if (opts?.useCache !== false) {
    const cached = getCachedProbe(provider, model);
    if (cached) return cached;
  }
  if (!providerHasKey(provider)) {
    return {
      model,
      providerId: provider.id,
      ok: false,
      kind: 'no_key',
      message: `Не задан API-ключ для ${provider.name}`,
      checkedAt: Date.now(),
    };
  }
  try {
    await sendChat({
      provider,
      model,
      messages: [{ id: 'probe', role: 'user', content: 'Ответь одним словом: ок', createdAt: Date.now() }],
      temperature: 0,
      stream: false,
      timeoutMs,
      signal: opts?.signal,
    });
    const result: ModelProbeResult = { model, providerId: provider.id, ok: true, kind: 'ok', message: 'Доступна', checkedAt: Date.now() };
    probeCache.set(probeCacheKey(provider, model), { result, expiresAt: Date.now() + 10 * 60 * 1000 });
    return result;
  } catch (err: any) {
    const c = classifyProbeError(err);
    const result: ModelProbeResult = { model, providerId: provider.id, ok: false, kind: c.kind, message: c.message, checkedAt: Date.now() };
    const ttl = c.kind === 'temp_unavailable' ? 60 * 1000 : c.kind === 'not_found' ? 10 * 60 * 1000 : 0;
    if (ttl > 0) probeCache.set(probeCacheKey(provider, model), { result, expiresAt: Date.now() + ttl });
    return result;
  }
}

export function buildModelCandidates(provider: ProviderConfig, currentModel?: string, knownGood: string[] = []): string[] {
  const out: string[] = [];
  const push = (m?: string | null) => {
    const v = (m || '').trim();
    if (v && !out.includes(v)) out.push(v);
  };
  push(currentModel);
  knownGood.forEach(push);
  (PREFERRED_MODELS[provider.id] || []).forEach(push);
  (provider.models || []).forEach(push);
  const def = DEFAULT_PROVIDERS.find((p) => p.id === provider.id);
  (def?.models || []).forEach(push);
  return out;
}

export interface FindAvailableResult {
  model: string | null;
  attempts: ModelProbeResult[];
}

export async function findAvailableModel(
  provider: ProviderConfig,
  candidates: string[],
  opts?: { maxAttempts?: number; timeoutMs?: number; signal?: AbortSignal }
): Promise<FindAvailableResult> {
  const maxAttempts = opts?.maxAttempts ?? 5;
  const attempts: ModelProbeResult[] = [];
  const seen = new Set<string>();
  let probed = 0;
  for (const model of candidates) {
    if (opts?.signal?.aborted) break;
    if (!model || seen.has(model)) continue;
    seen.add(model);
    const cached = getCachedProbe(provider, model);
    if (!cached && probed >= maxAttempts) break;
    const result = cached || (await probeModel(provider, model, { timeoutMs: opts?.timeoutMs, useCache: false, signal: opts?.signal }));
    if (!cached) probed++;
    attempts.push(result);
    if (result.ok) return { model: result.model, attempts };
    if (result.kind === 'aborted') break;
    if (result.kind === 'auth' || result.kind === 'no_key') break;
  }
  return { model: null, attempts };
}

export function summarizeProbeAttempts(attempts: ModelProbeResult[]): string {
  if (!attempts.length) return 'ни одна модель не проверена';
  return attempts
    .map((a) => `${a.model}: ${a.kind === 'ok' ? 'доступна' : a.kind === 'not_found' ? '404' : a.kind === 'temp_unavailable' ? 'временно недоступна (429/503)' : a.kind === 'aborted' ? 'отменено' : a.kind === 'no_key' ? 'нет ключа' : a.kind === 'auth' ? 'ключ отклонён' : a.kind}`)
    .join(' · ');
}
