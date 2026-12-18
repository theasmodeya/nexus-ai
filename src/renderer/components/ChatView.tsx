import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneLight, vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { Attachment, ChatSession, ReasoningEffort, TokenUsage } from '../types';
import { MAX_ATTACHMENTS_PER_MESSAGE, filesToAttachments } from '../lib/attachments';
import { REASONING_EFFORT_OPTIONS, normalizeReasoningEffort } from '../lib/reasoning';
import EyeIndicator, { EyePhase } from './EyeIndicator';

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function CodeBlock(props: { children?: React.ReactNode; className?: string; light?: boolean }) {
  const [copied, setCopied] = useState(false);
  const code = String(props.children ?? '').replace(/\n$/, '');
  const match = /language-(\w+)/.exec(props.className || '');
  const inline = !match && !code.includes('\n');
  if (inline) return <code className={props.className}>{props.children}</code>;
  return (
    <div className="code-block-wrap">
      <button
        className="copy-btn"
        title="Скопировать код"
        onClick={async () => {
          const ok = await copyTextToClipboard(code);
          if (ok) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }
        }}
      >
        {copied ? '✓ Скопировано' : '⧉ Копировать'}
      </button>
      <SyntaxHighlighter style={(props.light ? oneLight : vscDarkPlus) as any} language={match?.[1] || 'text'} PreTag="div">
        {code}
      </SyntaxHighlighter>
    </div>
  );
}

function Markdown({ text, light }: { text: string; light?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        code(props: any) {
          return <CodeBlock className={props.className} light={light}>{props.children}</CodeBlock>;
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

export function formatUsage(u?: TokenUsage): string {
  if (!u) return '';
  const parts: string[] = [];
  if (u.totalTokens) parts.push(`~${u.totalTokens.toLocaleString('ru-RU')} токенов`);
  if (u.costUsd !== undefined) parts.push(`~$${u.costUsd < 0.01 ? u.costUsd.toFixed(4) : u.costUsd.toFixed(3)}`);
  if (u.durationMs) parts.push(`${(u.durationMs / 1000).toFixed(1)} с`);
  return parts.join(' · ');
}

interface CompareSideView {
  modelLabel: string;
  text: string;
  usage?: TokenUsage;
  loading: boolean;
  error?: string;
}

interface CompareResultView {
  id: string;
  prompt: string;
  a: CompareSideView;
  b: CompareSideView;
}

export default function ChatView(props: {
  session: ChatSession | null;
  input: string;
  setInput: (v: string) => void;
  onSend: () => void;
  isGenerating: boolean;
  onStop: () => void;
  noKey: boolean;
  providerName: string;
  pluginCommands?: { id: string; title: string; prompt: string }[];
  attachments?: Attachment[];
  onAttachmentsChange?: (atts: Attachment[]) => void;
  compareOn?: boolean;
  onToggleCompare?: (v: boolean) => void;
  compareSecondKey?: string;
  onCompareSecondChange?: (key: string) => void;
  modelOptions?: { key: string; label: string }[];
  compareResults?: CompareResultView[];
  onPickBest?: (id: string, side: 'a' | 'b') => void;
  theme?: string;
  accentColor?: string;
  readingUntil?: number | null;
  readingDurationMs?: number;
  chatModelStatusText?: string;
  chatModelStatusCls?: string;
  chatModelStatusMessage?: string;
  chatAutoPicking?: boolean;
  reasoningEffort?: ReasoningEffort;
  onReasoningEffortChange?: (v: ReasoningEffort) => void;
  onAutoPickChatModel?: () => void;
  onEditAndResend?: (id: string, text: string) => void;
  onRegenerate?: (id: string) => void;
  onOpenSettings: () => void;
}) {
  const {
    session, input, setInput, onSend, isGenerating, onStop, noKey, providerName, pluginCommands,
    attachments, onAttachmentsChange, compareOn, onToggleCompare, compareSecondKey, onCompareSecondChange,
    modelOptions, compareResults, onPickBest, readingUntil, readingDurationMs, chatModelStatusText, chatModelStatusCls, chatModelStatusMessage, chatAutoPicking, onAutoPickChatModel, onEditAndResend, onRegenerate, onOpenSettings,
  } = props;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const prevMsgCountRef = useRef(0);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const voiceBaseRef = useRef('');

  // Фазы глаза: читает (пока идёт чтение) -> пишет (стрим) -> done (короткое моргание).
  const [eyeNow, setEyeNow] = useState(() => Date.now());
  const [eyeDoneUntil, setEyeDoneUntil] = useState(0);
  const wasGeneratingRef = useRef(false);
  useEffect(() => {
    if (isGenerating) {
      wasGeneratingRef.current = true;
      setEyeDoneUntil(0);
      const id = setInterval(() => setEyeNow(Date.now()), 50);
      return () => clearInterval(id);
    }
    if (wasGeneratingRef.current) {
      wasGeneratingRef.current = false;
      setEyeDoneUntil(Date.now() + 850);
      const id = setInterval(() => setEyeNow(Date.now()), 50);
      return () => clearInterval(id);
    }
    return undefined;
  }, [isGenerating]);
  let eyePhase: EyePhase | null = null;
  let eyeProgress = 0;
  if (isGenerating && readingUntil) {
    if (eyeNow < readingUntil) {
      eyePhase = 'reading';
      eyeProgress = readingDurationMs ? Math.max(0, Math.min(1, 1 - (readingUntil - eyeNow) / readingDurationMs)) : 0;
    } else {
      eyePhase = 'writing';
    }
  } else if (!isGenerating && eyeDoneUntil && eyeNow < eyeDoneUntil) {
    eyePhase = 'done';
    eyeProgress = Math.max(0, Math.min(1, 1 - (eyeDoneUntil - eyeNow) / 850));
  }
  // Постоянный глаз по центру над полем ввода: ВСЕГДА закрыт в покое и при печати.
  // Открывается только после отправки: читает сообщение и пишет ответ (фаза из генерации выше).
  const persistentPhase: EyePhase = eyePhase ?? 'idle';
  const persistentProgress = eyePhase === 'reading' ? eyeProgress : 0;

  const lastMessageContent = session?.messages[session.messages.length - 1]?.content;
  useEffect(() => {
    const count = session?.messages.length || 0;
    const hasCompareResults = (compareResults?.length || 0) > 0;
    // Пустой чат: экран приветствия не должен уезжать под автопрокрутку вниз —
    // если он выше области сообщений, заголовок иначе обрежется сверху.
    if (count === 0 && !hasCompareResults) {
      prevMsgCountRef.current = count;
      if (messagesRef.current) messagesRef.current.scrollTop = 0;
      return;
    }
    // Скроллим вниз только если пользователь уже внизу (при стриме — без анимации,
    // чтобы не было наслаивающихся smooth-эффектов на каждый токен).
    if (!stickBottomRef.current) return;
    const isNewMessage = count !== prevMsgCountRef.current;
    prevMsgCountRef.current = count;
    endRef.current?.scrollIntoView({ behavior: isNewMessage ? 'smooth' : 'auto' });
  }, [session?.messages.length, lastMessageContent, compareResults?.length]);

  function handleMessagesScroll() {
    const el = messagesRef.current;
    if (!el) return;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    setShowScrollDown(!stickBottomRef.current);
  }

  function scrollBottomNow() {
    stickBottomRef.current = true;
    setShowScrollDown(false);
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  }

  async function addFiles(files: FileList | File[] | null) {
    if (!files) return;
    const list = Array.from(files as ArrayLike<File>);
    // Картинки -> вложения vision-моделей; текстовые/логи -> дописываем в поле ввода.
    const images = list.filter((f) => f.type.startsWith('image/'));
    if (images.length && onAttachmentsChange) {
      const atts = await filesToAttachments(images);
      if (atts.length) onAttachmentsChange([...(attachments || []), ...atts].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
    }
    let texts = '';
    for (const f of list) {
      if (f.type.startsWith('image/')) continue;
      if (f.size > 512 * 1024) continue;
      try {
        const t = await f.text();
        texts += `\n\n--- файл: ${f.name} ---\n${t.slice(0, 8000)}`;
      } catch {}
    }
    if (texts) setInput(input + texts);
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (e.clipboardData?.files?.length) {
      e.preventDefault();
      void addFiles(e.clipboardData.files);
    }
  }

  function toggleVoice() {
    const w: any = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (listening) {
      try { recognitionRef.current?.stop(); } catch {}
      setListening(false);
      return;
    }
    if (!SR) {
      setVoiceError('Голосовой ввод недоступен в этой версии (нужен браузер/движок с распознаванием речи).');
      return;
    }
    setVoiceError('');
    try {
      const rec = new SR();
      rec.lang = 'ru-RU';
      rec.interimResults = true;
      voiceBaseRef.current = input ? input + ' ' : '';
      rec.onresult = (ev: any) => {
        let text = '';
        for (let i = 0; i < ev.results.length; i++) text += ev.results[i][0]?.transcript || '';
        setInput(voiceBaseRef.current + text);
      };
      rec.onend = () => setListening(false);
      rec.onerror = (ev: any) => {
        setListening(false);
        const code = String(ev?.error || '');
        setVoiceError(
          code === 'not-allowed' || code === 'service-not-allowed'
            ? 'Микрофон запрещён: разреши доступ к микрофону для Nexus AI.'
            : code === 'audio-capture'
              ? 'Микрофон не найден.'
              : code === 'network'
                ? 'Распознавание не работает без сети или сервис речи недоступен в Electron.'
                : 'Голосовой ввод недоступен в этой версии (нужен браузер/движок с распознаванием речи).'
        );
      };
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }

  function autoSize() {
    const el = taRef.current;
    if (!el) return;
    el.style.height = '24px';
    el.style.height = Math.min(el.scrollHeight, 180) + 'px';
  }

  useEffect(() => { autoSize(); }, [input]);

  useEffect(() => () => {
    try { recognitionRef.current?.stop(); } catch {}
  }, []);

  const suggestions: { title: string; prompt: string }[] = [
    ...(pluginCommands || []).map((c) => ({ title: c.title, prompt: c.prompt })),
    { title: 'Объясни код простыми словами', prompt: 'Объясни код простыми словами' },
    { title: 'Напиши калькулятор на C++', prompt: 'Напиши калькулятор на C++' },
    { title: 'Как работает async/await?', prompt: 'Как работает async/await?' },
    { title: 'Сделай пример на C#', prompt: 'Сделай пример на C#' },
  ];

  const hasCompare = !!compareOn;

  function renderCompareSide(result: CompareResultView, sideKey: 'a' | 'b') {
    const side = sideKey === 'a' ? result.a : result.b;
    return (
      <div className="compare-panel" key={sideKey}>
        <div className="compare-panel-head">
          <span className="compare-badge">{sideKey === 'a' ? 'A' : 'B'}</span>
          <span className="compare-model">{side.modelLabel}</span>
        </div>
        <div className="compare-panel-body msg-bubble">
          {side.loading && !side.text ? (
            <div className="typing-indicator"><span /><span /><span /></div>
          ) : side.error ? (
            <div style={{ color: '#f2a0a0' }}>Ошибка: {side.error}</div>
          ) : side.text ? (
            <Markdown light={props.theme === 'light'} text={side.text} />
          ) : (
            <div style={{ color: 'var(--text-dim)' }}>Нет ответа</div>
          )}
          {side.usage && <div className="msg-model">{formatUsage(side.usage)}</div>}
        </div>
        <button className="btn compare-best" disabled={!side.text || side.loading} onClick={() => onPickBest?.(result.id, sideKey)}>
          👍 Лучший ответ
        </button>
      </div>
    );
  }

  return (
    <div className="chat-layout">
      <div className="chat-topbar">
        <span className="chat-topbar-left">
          <button type="button" className={`chip compare-toggle ${hasCompare ? 'active' : ''}`} onClick={() => onToggleCompare?.(!hasCompare)} title="Сравнить две модели бок о бок">
            ⚖ A/B сравнение
          </button>
          {hasCompare && (
            <label className="compare-second-label">
              Модель B:
              <select className="model-select compare-second-select" value={compareSecondKey} onChange={(e) => onCompareSecondChange?.(e.target.value)}>
                {(modelOptions || []).map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </label>
          )}
        </span>
        <span className="chat-topbar-hint small-muted">
          {hasCompare ? 'Один вопрос — две модели параллельно (A — выбранная сверху)' : 'Вставь картинку Ctrl+V или прикрепи 📎'}
        </span>
        <span className="chat-topbar-right">
          <label className="compare-second-label" title="Напряжение нейросети: глубина рассуждения перед ответом (поддерживается не всеми моделями)">
            🧠 Напряжение:
            <select
              className="model-select effort-select"
              value={normalizeReasoningEffort(props.reasoningEffort)}
              onChange={(e) => props.onReasoningEffortChange?.(normalizeReasoningEffort(e.target.value))}
            >
              {REASONING_EFFORT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          {chatModelStatusText && (
            <span className={`status-pill ${chatModelStatusCls || ''}`} title={chatModelStatusMessage || ''}>{chatModelStatusText}</span>
          )}
          <button className="btn ghost" style={{ padding: '5px 10px', fontSize: 12 }} disabled={chatAutoPicking} onClick={() => onAutoPickChatModel?.()} title="Проверить модели провайдера и выбрать доступную (как у агентов)">
            {chatAutoPicking ? '⏳ Подбираем...' : '🔎 Подобрать модель'}
          </button>
        </span>
      </div>
      {chatModelStatusMessage && (
        <div className="small-muted" style={{ padding: '0 24px 2px', maxWidth: 1100, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>{chatModelStatusMessage}</div>
      )}

      {!hasCompare && (
        <div className={`persistent-eye-top ${(props.session?.messages?.length || 0) > 0 ? 'eye-pos-chat' : 'eye-pos-empty'}`}>
          <EyeIndicator phase={persistentPhase} progress={persistentProgress} accentColor={props.accentColor} theme={props.theme} />
          <div className="eye-label">
            {persistentPhase === 'reading'
              ? isGenerating ? 'Читаю сообщение…' : ''
              : persistentPhase === 'writing'
                ? 'Пишу ответ…'
                : ''}
          </div>
        </div>
      )}

      <div className="chat-messages" ref={messagesRef} onScroll={handleMessagesScroll}>
        <div className="chat-messages-inner">
          {hasCompare ? (
            <>
              {(compareResults || []).length === 0 ? (
                <div className="chat-empty">
                  <div className="hello" style={{ fontSize: 30 }}>Сравнение моделей A/B</div>
                  <div className="hello-sub">Задай один вопрос ниже — выбранная модель и модель B ответят параллельно. Лучший ответ можно отправить в обычный чат.</div>
                </div>
              ) : (
                (compareResults || []).map((r) => (
                  <div key={r.id} className="compare-entry">
                    <div className="compare-prompt">Q: {r.prompt}</div>
                    <div className="compare-grid">
                      {renderCompareSide(r, 'a')}
                      {renderCompareSide(r, 'b')}
                    </div>
                  </div>
                ))
              )}
            </>
          ) : !session || session.messages.length === 0 ? (
            <div className="chat-empty">
              <div className="hello">Чем могу помочь?</div>
              <div className="hello-sub">Обычный чат в стиле Gemini. Выбери модель сверху и начни диалог.</div>
              {noKey && (
                <div className="inline-note warn" style={{ marginBottom: 18, maxWidth: 620 }}>
                  Для провайдера <b>{providerName}</b> не задан API-ключ — будет демо-ответ.{' '}
                  <button className="btn ghost" style={{ padding: '2px 8px', marginLeft: 4 }} onClick={onOpenSettings}>Открыть настройки</button>
                </div>
              )}
              <div className="suggestion-chips">
                {suggestions.map((s) => (
                  <button key={s.title + s.prompt} className="chip" onClick={() => { setInput(s.prompt); taRef.current?.focus(); }}>{s.title}</button>
                ))}
              </div>
            </div>
          ) : (
            session.messages.map((m) => (
              <div key={m.id} className={`msg ${m.role === 'user' ? 'user' : 'assistant'}`}>
                <div className="msg-avatar">{m.role === 'user' ? 'Вы' : 'N'}</div>
                <div className="msg-bubble">
                  {m.role === 'user' ? (
                    <>
                      {!!m.attachments?.length && (
                        <div className="msg-attachments">
                          {m.attachments.map((a) => (
                            <img key={a.id} src={a.dataUrl} alt={a.name} title={a.name} />
                          ))}
                        </div>
                      )}
                      {editingId === m.id ? (
                        <div className="msg-edit-box">
                          <textarea value={editingDraft} onChange={(e) => setEditingDraft(e.target.value)} rows={3} autoFocus />
                          <div className="msg-edit-actions">
                            <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setEditingId(null)}>Отмена</button>
                            <button className="btn primary" style={{ padding: '4px 12px', fontSize: 12 }} disabled={!editingDraft.trim() || isGenerating} onClick={() => { const id = m.id; const t = editingDraft; setEditingId(null); onEditAndResend?.(id, t); }}>Отправить заново</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div>{m.content}</div>
                          {!isGenerating && (
                            <div className="msg-actions-row">
                              <button className="pane-btn" title="Скопировать сообщение" onClick={() => { void copyTextToClipboard(m.content); }}>⧉ Копировать</button>
                              {onEditAndResend && (
                                <button className="pane-btn" title="Изменить сообщение и отправить заново" onClick={() => { setEditingId(m.id); setEditingDraft(m.content); }}>✎ Изменить</button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </>
                  ) : m.content ? (
                    <Markdown light={props.theme === 'light'} text={m.content} />
                  ) : (
                    <div className="typing-indicator"><span /><span /><span /></div>
                  )}
                  {m.role === 'assistant' && (m.model || m.usage) && (
                    <div className="msg-model">
                      {m.model || ''}
                      {m.model && m.usage ? ' · ' : ''}
                      {formatUsage(m.usage)}
                    </div>
                  )}
                  {m.role === 'assistant' && m.content && !isGenerating && (
                    <div className="msg-actions-row">
                      <button className="pane-btn" title="Скопировать ответ" onClick={() => { void copyTextToClipboard(m.content); }}>⧉ Копировать</button>
                      {onRegenerate && (
                        <button className="pane-btn" title="Сгенерировать ответ заново" onClick={() => onRegenerate(m.id)}>↻ Заново</button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      </div>

      {showScrollDown && (
        <button className="scroll-down-btn" onClick={scrollBottomNow} title="Вниз к последнему сообщению">↓ Вниз</button>
      )}
      <div className="composer-wrap">
        <div className={`composer ${isGenerating ? 'composer-generating' : ''}`}>
          <div className={`composer-attachments ${attachments?.length ? 'has-items' : ''}`} aria-hidden={!attachments?.length}>
            {(attachments || []).map((a) => (
              <span key={a.id} className="composer-att">
                <img src={a.dataUrl} alt={a.name} />
                <span className="composer-att-name">{a.name}</span>
                <button type="button" title="Убрать" onClick={() => onAttachmentsChange?.((attachments || []).filter((x) => x.id !== a.id))}>✕</button>
              </span>
            ))}
          </div>
          <div className="composer-row">
            <input ref={fileRef} type="file" accept="image/*,.txt,.log,.md,.json,.yaml,.yml,.csv" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
            <button type="button" className="send-btn ghost-btn" title="Прикрепить картинку" onClick={() => fileRef.current?.click()}>📎</button>
            <button type="button" className={`send-btn ghost-btn ${listening ? 'listening' : ''}`} title={listening ? 'Остановить запись' : 'Голосовой ввод'} onClick={toggleVoice}>🎤</button>
            <textarea
              ref={taRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              placeholder={hasCompare ? 'Вопрос для сравнения двух моделей...' : 'Спроси что угодно... (картинку можно вставить Ctrl+V)'}
              rows={1}
            />
            <div className="composer-actions">
              {isGenerating ? (
                <button type="button" className="send-btn stop" onClick={onStop} title="Остановить"><span className="send-icon">■</span></button>
              ) : (
                <button type="button" className="send-btn" onClick={() => onSend()} disabled={!input.trim() && !(attachments?.length)} title="Отправить"><span className="send-icon">➤</span></button>
              )}
            </div>
          </div>
          {voiceError && <div className="inline-note warn" style={{ padding: '0 4px' }}>🎤 {voiceError}</div>}
          <div className="composer-hint">
            <span>Enter — отправить, Shift+Enter — новая строка{listening ? ' · 🎤 слушаю…' : ''}</span>
            <span>{noKey ? 'Демо-режим (без ключа)' : providerName}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
