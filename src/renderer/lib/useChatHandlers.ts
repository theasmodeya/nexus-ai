import { type Dispatch, type SetStateAction } from 'react';
import type { AppSettings, Attachment, ChatSession, Message, ModelCheckStatus, ModelSelection, Mode, ProviderConfig, ProviderId, TokenUsage } from '../types';
import { buildModelCandidates, classifyProbeError, findAvailableModel, listModels, providerHasKey, sendChat, summarizeProbeAttempts, withUsageCost } from './providers';
import { getDemoResponse } from './pipeline';
import { readingDurationMs } from './eyeReading';
import { uid } from './defaults';
import { type CompareResult, type CompareSide } from './appStorage';

type Page = 'main' | 'settings' | 'agents' | 'plugins' | 'phone';

export interface ChatHandlersCtx {
  mode: Mode;
  setPage: Dispatch<SetStateAction<Page>>;
  settings: AppSettings;
  sessions: ChatSession[];
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  isGenerating: boolean;
  setIsGenerating: Dispatch<SetStateAction<boolean>>;
  agentChatGenerating: boolean;
  setAgentChatGenerating: Dispatch<SetStateAction<boolean>>;
  chatAttachments: Attachment[];
  setChatAttachments: Dispatch<SetStateAction<Attachment[]>>;
  setEyeReading: Dispatch<SetStateAction<{ until: number; durationMs: number } | null>>;
  agentAttachments: Attachment[];
  setAgentAttachments: Dispatch<SetStateAction<Attachment[]>>;
  compareOn: boolean;
  setCompareOn: Dispatch<SetStateAction<boolean>>;
  compareSecond: ModelSelection;
  compareResults: CompareResult[];
  setCompareResults: Dispatch<SetStateAction<CompareResult[]>>;
  setChatPicking: Dispatch<SetStateAction<boolean>>;
  chatRunRef: { current: { runId: number; controller: AbortController; sessionId: string; asstId: string } | null };
  chatRunCounterRef: { current: number };
  agentChatBusyRef: { current: boolean };
  activeSession: ChatSession | null;
  pushToast: (text: string, kind?: 'ok' | 'err' | 'info') => void;
  notifyDone: (title: string, body: string) => void;
  ensureSessionForMode: (targetMode: Mode) => ChatSession;
  updateSession: (id: string, updater: (s: ChatSession) => ChatSession) => void;
  getActiveProvider: () => ProviderConfig;
  setActiveModel: (provider: ProviderId, model: string) => void;
  updateProvider: (id: ProviderId, patch: Partial<ProviderConfig>) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
}

export default function useChatHandlers(ctx: ChatHandlersCtx) {
  const { setPage, settings, sessions, input, setInput, isGenerating, setIsGenerating, agentChatGenerating, setAgentChatGenerating, chatAttachments, setChatAttachments, setEyeReading, agentAttachments, setAgentAttachments, compareOn, setCompareOn, compareSecond, compareResults, setCompareResults, setChatPicking, chatRunRef, chatRunCounterRef, agentChatBusyRef, activeSession, pushToast, notifyDone, ensureSessionForMode, updateSession, getActiveProvider, setActiveModel, updateProvider, updateSettings } = ctx;
  async function handleAutoPickChatModel() {
    const provider = getActiveProvider();
    const currentModel = settings.activeChatModel.model;
    if (!providerHasKey(provider)) {
      updateSettings({
        chatModelStatus: 'no_key',
        chatModelCheckedAt: Date.now(),
        chatModelStatusMessage: `Не задан API-ключ для ${provider.name}. Вставь ключ в Настройках.`,
      });
      return;
    }
    setChatPicking(true);
    updateSettings({ chatModelStatus: 'checking', chatModelStatusMessage: 'Проверяем доступные модели провайдера...' });
    try {
      let prov = provider;
      try {
        const refreshed = await listModels(provider);
        if (refreshed.length) {
          const merged = Array.from(new Set([...(provider.models || []), ...refreshed]));
          prov = { ...provider, models: merged };
          updateProvider(provider.id, { models: merged });
        }
      } catch {}
      const knownGood = settings.agents
        .filter((a) => a.provider === provider.id && a.modelStatus === 'ok' && a.model)
        .map((a) => a.model);
      const candidates = buildModelCandidates(prov, currentModel, knownGood);
      const found = await findAvailableModel(prov, candidates, { maxAttempts: 6 });
      const checkedAt = Date.now();
      if (found.model) {
        if (found.model !== currentModel) setActiveModel(provider.id, found.model);
        updateSettings({
          chatModelStatus: 'ok',
          chatModelCheckedAt: checkedAt,
          chatModelStatusMessage: found.model === currentModel
            ? `Модель ${found.model} доступна.`
            : `Автоподбор: выбрана доступная модель ${found.model}. Проверено: ${summarizeProbeAttempts(found.attempts)}`,
        });
      } else {
        const last = found.attempts[found.attempts.length - 1];
        const status: ModelCheckStatus =
          last?.kind === 'not_found' ? 'not_found' : last?.kind === 'temp_unavailable' ? 'temp_unavailable' : last?.kind === 'auth' ? 'auth' : last?.kind === 'no_key' ? 'no_key' : 'error';
        updateSettings({
          chatModelStatus: status,
          chatModelCheckedAt: checkedAt,
          chatModelStatusMessage: `Рабочая модель не найдена. Проверено: ${summarizeProbeAttempts(found.attempts)}`,
        });
      }
    } finally {
      setChatPicking(false);
    }
  }
  
  async function handleSendChat(overrideText?: string, overrideHistory?: Message[], overrideAttachments?: Attachment[], targetSession?: ChatSession | null) {
    // Защита: если сюда случайно прилетел параметр события клика (кнопка без обёртки) — не падаем, берём текст из поля.
    const hasOverride = typeof overrideText === 'string';
    let text = (hasOverride ? (overrideText as string) : input).trim();
    const pendingAttachments = overrideAttachments ?? (targetSession?.mode === 'agent' ? agentAttachments : chatAttachments);
    const isAgentChat = targetSession?.mode === 'agent';
    if ((!text && !pendingAttachments.length) || (isAgentChat ? agentChatGenerating : isGenerating)) return;
    // OpenCode-стиль JS-плагины: хук chat.message может изменить текст перед отправкой
    try {
      const hookIds = settings.plugins.filter((p) => p.enabled && !p.error && p.format === 'opencode-js' && (p.contributes?.hooks || []).includes('chat.message')).map((p) => p.id);
      const runHooks = window.nexus?.plugins?.runChatMessageHooks;
      if (hookIds.length && runHooks) {
        const r = await runHooks(hookIds, text);
        if (r && typeof r.text === 'string' && r.text.trim()) text = r.text.trim();
      }
    } catch {}
    if (!text && !pendingAttachments.length) return;
    if (!text && pendingAttachments.length) text = 'Что это? Опиши изображение.';
    let session = targetSession || activeSession;
    if (!session) {
      session = ensureSessionForMode(targetSession ? targetSession.mode : 'chat');
    }
    if (compareOn && !hasOverride) {
      setInput('');
      await handleCompareSend(text);
      return;
    }
    const sentAttachments = pendingAttachments;
    const userMsg: Message = {
      id: uid('m'),
      role: 'user',
      content: text,
      createdAt: Date.now(),
      ...(sentAttachments.length ? { attachments: sentAttachments } : {}),
    };
    const asstId = uid('m');
    const asstMsg: Message = { id: asstId, role: 'assistant', content: '', createdAt: Date.now(), model: `${settings.activeChatModel.provider}/${settings.activeChatModel.model}` };
  
    updateSession(session.id, (s) => ({
      ...s,
      title: s.messages.length === 0 ? text.slice(0, 40) : s.title,
      messages: [...s.messages, userMsg, asstMsg],
      updatedAt: Date.now(),
    }));
    setInput('');
    setChatAttachments([]);
    if (isAgentChat) setAgentAttachments([]);
    if (isAgentChat) {
      agentChatBusyRef.current = true;
      setAgentChatGenerating(true);
    } else {
      setIsGenerating(true);
    }
    const startedAt = Date.now();
    const readDurationMs = readingDurationMs(text, settings.eyeReadingShortSec, settings.eyeReadingLongSec);
    const readUntil = startedAt + readDurationMs;
    setEyeReading({ until: readUntil, durationMs: readDurationMs });
    let capturedUsage: TokenUsage | undefined;
    const controller = new AbortController();
    const runId = ++chatRunCounterRef.current;
    chatRunRef.current = { runId, controller, sessionId: session.id, asstId };
    const isCurrent = () => chatRunRef.current?.runId === runId;
    let partialText = '';
  
    const provider = getActiveProvider();
    const useDemo = !providerHasKey(provider);
  
    try {
      if (useDemo) {
        const demo = getDemoResponse(text);
        // simulate streaming
        let acc = '';
        for (const ch of demo) {
          if (!isCurrent()) break;
          acc += ch;
          await new Promise((r) => setTimeout(r, 8));
          if (Date.now() < readUntil) continue; // глаз ещё «читает» — текст придерживаем
          const snap = acc;
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: snap } : m)),
            updatedAt: Date.now(),
          }));
        }
        if (isCurrent() && acc) {
          const snapAll = acc;
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: snapAll } : m)),
            updatedAt: Date.now(),
          }));
        }
        if (isCurrent()) {
          const estIn = Math.ceil(text.length / 4);
          const estOut = Math.ceil(acc.length / 4);
          const usage = withUsageCost(settings.activeChatModel.model, { inputTokens: estIn, outputTokens: estOut, totalTokens: estIn + estOut, durationMs: Date.now() - startedAt });
          updateSession(session!.id, (s) => ({ ...s, messages: s.messages.map((m) => (m.id === asstId ? { ...m, usage } : m)) }));
        }
      } else {
        const history = overrideHistory ? [...overrideHistory, userMsg] : [...(sessions.find((s) => s.id === session!.id)?.messages || []), userMsg].filter((m) => m.id !== asstId);
        let acc = '';
        let flushed = '';
        let lastFlush = 0;
        let readFlushTimer: ReturnType<typeof setTimeout> | undefined;
        const flushTokens = (force = false) => {
          if (!isCurrent()) return;
          const now = Date.now();
          if (!force && now < readUntil) {
            // Фаза чтения: токены копятся в буфере и покажутся со стартом фазы «Пишу».
            if (readFlushTimer) clearTimeout(readFlushTimer);
            readFlushTimer = setTimeout(() => flushTokens(true), Math.max(0, readUntil - now + 10));
            return;
          }
          if (!force && now - lastFlush < 100) return;
          lastFlush = now;
          flushed = acc;
          const snap = acc;
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: snap } : m)),
            updatedAt: Date.now(),
          }));
        };
        // Автопроверка/автоподбор модели перед отправкой (как у агентов) + запасные модели при 404/503.
        let effectiveModel = settings.activeChatModel.model;
        let attemptCandidates: string[] = [effectiveModel];
        if ((settings.chatAutoPickBeforeSend ?? true) && providerHasKey(provider)) {
          try {
            const knownGood = settings.agents.filter((a) => a.provider === provider.id && a.modelStatus === 'ok' && a.model).map((a) => a.model);
            const cands = buildModelCandidates(provider, effectiveModel, knownGood);
            const found = await findAvailableModel(provider, cands, { maxAttempts: 5, signal: controller.signal });
            if (found.model) {
              attemptCandidates = [found.model, ...cands.filter((m) => m !== found.model)];
              if (found.model !== effectiveModel) {
                effectiveModel = found.model;
                setActiveModel(provider.id, found.model);
              }
              updateSettings({ chatModelStatus: 'ok', chatModelCheckedAt: Date.now(), chatModelStatusMessage: `Модель ${found.model} доступна.` });
            }
          } catch {}
        }
        let lastSendError: any = null;
        for (let attemptIdx = 0; attemptIdx < 4; attemptIdx++) {
          const modelToTry = attemptCandidates[attemptIdx] || effectiveModel;
          acc = '';
          partialText = '';
          flushed = '';
          capturedUsage = undefined;
          try {
            await sendChat({
              provider,
              model: modelToTry,
              messages: history,
              temperature: 0.7,
              reasoningEffort: settings.reasoningEffort,
              stream: true,
              signal: controller.signal,
              onUsage: (u) => { capturedUsage = u; },
              onToken: (token) => {
                if (!isCurrent()) return;
                acc += token;
                partialText = acc;
                flushTokens(false);
              },
            });
            if (modelToTry !== effectiveModel) {
              effectiveModel = modelToTry;
              setActiveModel(provider.id, modelToTry);
              updateSettings({ chatModelStatus: 'ok', chatModelCheckedAt: Date.now(), chatModelStatusMessage: `Автоподбор при ошибке: выбрана доступная модель ${modelToTry}.` });
            } else if (attemptIdx > 0) {
              updateSettings({ chatModelStatus: 'ok', chatModelCheckedAt: Date.now(), chatModelStatusMessage: `Модель ${modelToTry} доступна.` });
            }
            lastSendError = null;
            break;
          } catch (err: any) {
            lastSendError = err;
            if (!isCurrent() || controller.signal.aborted) throw err;
            const kind = classifyProbeError(err).kind;
            const status: ModelCheckStatus = kind === 'not_found' ? 'not_found' : kind === 'temp_unavailable' ? 'temp_unavailable' : kind === 'auth' ? 'auth' : kind === 'no_key' ? 'no_key' : 'error';
            updateSettings({ chatModelStatus: status, chatModelCheckedAt: Date.now(), chatModelStatusMessage: String(err?.message || err).slice(0, 300) });
            if (kind !== 'not_found' && kind !== 'temp_unavailable') throw err;
            if (attemptIdx >= 3 || !attemptCandidates[attemptIdx + 1]) throw err;
            // следующая доступная модель из списка попробуется автоматически
          }
        }
        if (lastSendError && !acc) throw lastSendError;
        if (Date.now() < readUntil) {
          await new Promise((r) => setTimeout(r, readUntil - Date.now()));
        }
        if (readFlushTimer) clearTimeout(readFlushTimer);
        if (acc && acc !== flushed) flushTokens(true);
        if (isCurrent()) {
          const durationMs = Date.now() - startedAt;
          const usage: TokenUsage = capturedUsage
            ? withUsageCost(effectiveModel, { ...capturedUsage, durationMs })
            : (() => {
                const estIn = Math.ceil(history.reduce((n, m) => n + m.content.length, 0) / 4);
                const estOut = Math.ceil(acc.length / 4);
                return withUsageCost(effectiveModel, { inputTokens: estIn, outputTokens: estOut, totalTokens: estIn + estOut, durationMs });
              })();
          updateSession(session!.id, (s) => ({ ...s, messages: s.messages.map((m) => (m.id === asstId ? { ...m, usage, model: `${provider.id}/${effectiveModel}` } : m)) }));
        }
        if (!acc && isCurrent()) {
          updateSession(session!.id, (s) => ({
            ...s,
            messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: '(пустой ответ модели)' } : m)),
          }));
        }
      }
      if (isCurrent()) {
        notifyDone('Onix: ответ готов', `${settings.activeChatModel.provider}/${settings.activeChatModel.model}`);
        pushToast('✅ Ответ готов — кликни, чтобы перейти к чату', 'ok');
      }
    } catch (err: any) {
      // Гонка Stop: если пользователь уже запустил новый запрос, старый молча выходит,
      // не затирая чужой ответ и не гася индикатор нового запроса.
      if (!isCurrent()) return;
      if (controller.signal.aborted) {
        updateSession(session!.id, (s) => ({
          ...s,
          messages: s.messages.map((m) => (m.id === asstId ? { ...m, content: m.content || 'Запрос остановлен.' } : m)),
          updatedAt: Date.now(),
        }));
      } else if (partialText) {
        // Сеть/таймаут оборвал стрим на середине: сохраняем уже принятый текст и честно помечаем обрыв.
        updateSession(session!.id, (s) => ({
          ...s,
          messages: s.messages.map((m) =>
            m.id === asstId ? { ...m, content: `${partialText}\n\n⚠ Ответ прервался (${err?.message || err}). Нажми «Заново», чтобы сгенерировать заново.` } : m
          ),
          updatedAt: Date.now(),
        }));
      } else {
        updateSession(session!.id, (s) => ({
          ...s,
          messages: s.messages.map((m) =>
            m.id === asstId ? { ...m, content: `Ошибка: ${err?.message || err}\n\nПроверьте API-ключ и модель в настройках (можно нажать «Загрузить модели»).` } : m
          ),
          updatedAt: Date.now(),
        }));
      }
    } finally {
      if (isCurrent()) {
        chatRunRef.current = null;
        setEyeReading(null);
        if (isAgentChat) {
          agentChatBusyRef.current = false;
          setAgentChatGenerating(false);
        } else {
          setIsGenerating(false);
        }
      }
    }
  }
  
  async function handleCompareSend(text: string) {
    const id = uid('cmp');
    const selA = settings.activeChatModel;
    const selB = compareSecond;
    const makeSide = (sel: ModelSelection): CompareSide => ({ modelLabel: `${sel.provider}/${sel.model}`, text: '', loading: true });
    const entry: CompareResult = { id, prompt: text, a: makeSide(selA), b: makeSide(selB) };
    setCompareResults((prev) => [entry, ...prev]);
    const runSide = async (sel: ModelSelection, sideKey: 'a' | 'b') => {
      const provider = settings.providers.find((p) => p.id === sel.provider) || settings.providers[0];
      const started = Date.now();
      let usage: TokenUsage | undefined;
      try {
        if (!providerHasKey(provider)) throw new Error(`Не задан API-ключ для ${provider.name}`);
        const reply = await sendChat({
          provider,
          model: sel.model,
          messages: [{ id: uid('m'), role: 'user', content: text, createdAt: Date.now() }],
          temperature: 0.7,
          reasoningEffort: settings.reasoningEffort,
          stream: false,
          onUsage: (u) => { usage = { ...u, durationMs: Date.now() - started }; },
        });
        const finalUsage = usage ? withUsageCost(sel.model, usage) : withUsageCost(sel.model, { inputTokens: Math.ceil(text.length / 4), outputTokens: Math.ceil(reply.length / 4), totalTokens: Math.ceil(text.length / 4) + Math.ceil(reply.length / 4), durationMs: Date.now() - started });
        setCompareResults((prev) => prev.map((r) => (r.id === id ? { ...r, [sideKey]: { ...r[sideKey], text: reply, usage: finalUsage, loading: false } } : r)));
      } catch (err: any) {
        setCompareResults((prev) => prev.map((r) => (r.id === id ? { ...r, [sideKey]: { ...r[sideKey], loading: false, error: String(err?.message || err) } } : r)));
      }
    };
    await Promise.allSettled([runSide(selA, 'a'), runSide(selB, 'b')]);
    notifyDone('Onix: сравнение готово', 'Обе модели ответили — выбери лучший ответ.');
  }
  
  function handlePickBest(resultId: string, sideKey: 'a' | 'b') {
    const r = compareResults.find((x) => x.id === resultId);
    if (!r) return;
    const side = sideKey === 'a' ? r.a : r.b;
    if (!side.text) return;
    let session = activeSession;
    if (!session || session.mode !== 'chat') session = ensureSessionForMode('chat');
    const userMsg: Message = { id: uid('m'), role: 'user', content: r.prompt, createdAt: Date.now() };
    const asstMsg: Message = { id: uid('m'), role: 'assistant', content: side.text, createdAt: Date.now(), model: side.modelLabel, usage: side.usage };
    updateSession(session.id, (s) => ({
      ...s,
      title: s.messages.length === 0 ? r.prompt.slice(0, 40) : s.title,
      messages: [...s.messages, userMsg, asstMsg],
      updatedAt: Date.now(),
    }));
    setCompareOn(false);
    setPage('main');
  }
  
  async function handleEditAndResend(msgId: string, newText: string) {
    const session = activeSession;
    if (!session || session.mode !== 'chat') return;
    const idx = session.messages.findIndex((m) => m.id === msgId);
    if (idx < 0 || !newText.trim()) return;
    const before = session.messages.slice(0, idx);
    updateSession(session.id, (s) => ({ ...s, messages: before, updatedAt: Date.now() }));
    await handleSendChat(newText.trim(), before, undefined);
  }
  
  async function handleRegenerate(msgId: string) {
    const session = activeSession;
    if (!session || session.mode !== 'chat') return;
    const idx = session.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const beforeAll = session.messages.slice(0, idx);
    const userPrev = [...beforeAll].reverse().find((m) => m.role === 'user');
    if (!userPrev) return;
    const userIdx = beforeAll.findIndex((m) => m.id === userPrev.id);
    const before = beforeAll.slice(0, userIdx);
    updateSession(session.id, (s) => ({ ...s, messages: before, updatedAt: Date.now() }));
    await handleSendChat(userPrev.content, before, userPrev.attachments);
  }
  
  function stopGenerating() {
    const cur = chatRunRef.current;
    if (!cur) return;
    // Сначала инвалидируем запуск: его catch/finally после этого ничего не тронут.
    chatRunRef.current = null;
    try { cur.controller.abort(); } catch {}
    updateSession(cur.sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === cur.asstId ? { ...m, content: m.content || 'Запрос остановлен.' } : m)),
      updatedAt: Date.now(),
    }));
    setIsGenerating(false);
    agentChatBusyRef.current = false;
    setAgentChatGenerating(false);
  }
  
  function stopAgentChat() {
    const cur = chatRunRef.current;
    if (!cur) return;
    chatRunRef.current = null;
    try { cur.controller.abort(); } catch {}
    updateSession(cur.sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === cur.asstId ? { ...m, content: m.content || 'Запрос остановлен.' } : m)),
      updatedAt: Date.now(),
    }));
    agentChatBusyRef.current = false;
    setAgentChatGenerating(false);
  }
  
  // Agent pipeline
  
  return { handleAutoPickChatModel, handleSendChat, handleCompareSend, handlePickBest, handleEditAndResend, handleRegenerate, stopGenerating, stopAgentChat };
}
