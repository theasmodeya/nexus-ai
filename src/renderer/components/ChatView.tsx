import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Ban, Bot, Brain, Calculator, Check, CheckCircle2, ChevronDown, KeyRound, Mic, Paperclip, Puzzle, Scale, Search, SendHorizontal, Square, Star, ThumbsUp, X, XCircle } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Attachment, ChatSession, PipelineKind, ReasoningEffort, TokenUsage } from '../types';
import { MAX_ATTACHMENTS_PER_MESSAGE, filesToAttachments } from '../lib/attachments';
import { REASONING_EFFORT_OPTIONS, normalizeReasoningEffort } from '../lib/reasoning';
import BlurText from './reactbits/BlurText';
import EyeIndicator, { EyePhase } from './EyeIndicator';
import Markdown from './Markdown';
import { copyTextToClipboard } from '../lib/clipboard';
import { startStickFollow } from '../lib/scrollFollow';

export { copyTextToClipboard };

// Живой статус генерации вместо трёх точек: работает всегда, пока идёт стрим —
// фаза, какая модель используется, прошло времени и примерно сколько токенов уже получено.
export function LiveStatus(props: { phase?: string; modelLabel?: string; startedAt?: number; chars?: number }) {
  const startRef = useRef(props.startedAt ?? Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const elapsedMs = Math.max(0, now - startRef.current);
  const secs = Math.floor(elapsedMs / 1000);
  const elapsed = secs < 60 ? `${secs} с` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const parts = ['Работает'];
  if (props.phase) parts.push(props.phase);
  if (props.modelLabel) parts.push(props.modelLabel);
  parts.push(elapsed);
  if (props.chars && props.chars > 0) parts.push(`~${Math.max(1, Math.round(props.chars / 3)).toLocaleString('ru-RU')} токенов`);
  return (
    <div className="live-status" role="status" aria-live="polite">
      <span className="live-status-dot" />
      <span>{parts.join(' · ')}</span>
    </div>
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
  pluginCommands?: { id: string; title: string; prompt: string; slash?: string; description?: string }[];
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
  currentModelKey?: string;
  onModelChange?: (key: string) => void;
  pipelineMode?: PipelineKind;
  onPipelineModeChange?: (mode: PipelineKind) => void;
  onRunPipeline?: (task: string, mode: PipelineKind) => void;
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
  const isGeneratingRef = useRef(isGenerating);
  isGeneratingRef.current = isGenerating;
  const lastMessagesScrollTopRef = useRef(0);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const prevMsgCountRef = useRef(0);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  // Голосовая ошибка не должна висеть вечно и налезать на подсказки: сама исчезает через 5 с
  useEffect(() => {
    if (!voiceError) return;
    const t = setTimeout(() => setVoiceError(''), 5000);
    return () => clearTimeout(t);
  }, [voiceError]);
  // Плашка чата живёт в верхней полосе приложения (слот #nexus-topbar-chat-slot в App)
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTopbarSlot(document.getElementById('nexus-topbar-chat-slot'));
  }, []);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCount, setFindCount] = useState(0);
  const [findIndex, setFindIndex] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [justDone, setJustDone] = useState(false);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const findRangesRef = useRef<Range[]>([]);
  const voiceBaseRef = useRef('');
  const modeMenuRef = useRef<HTMLDivElement | null>(null);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  useEffect(() => {
    if (!modeMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!modeMenuRef.current?.contains(event.target as Node)) setModeMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
  }, [modeMenuOpen]);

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
  // Плавное следование за низом (как в OpenCode): пока пользователь у низа,
  // лента мягко подплывает к новым сообщениям; прокрутил вверх — не дёргаем.
  useEffect(() => {
    const el = messagesRef.current;
    if (!el) return;
    // Следуем за ответом только пока он генерируется. После завершения
    // оставляем scrollTop на месте, чтобы финальная перерисовка не дала микросдвиг.
    return startStickFollow(el, () => stickBottomRef.current && isGeneratingRef.current);
  }, []);
  useEffect(() => {
    const count = session?.messages.length || 0;
    const hasCompareResults = (compareResults?.length || 0) > 0;
    const wasEmpty = prevMsgCountRef.current === 0;
    prevMsgCountRef.current = count;
    // Пустой чат: экран приветствия не должен уезжать под автопрокрутку вниз.
    if (count === 0 && !hasCompareResults) {
      stickBottomRef.current = false;
      if (messagesRef.current) messagesRef.current.scrollTop = 0;
      return;
    }
    // Первое сообщение после пустого чата — снова следуем за низом.
    if (wasEmpty && count > 0) stickBottomRef.current = true;
  }, [session?.id, session?.messages.length, compareResults?.length]);

  function handleMessagesScroll() {
    const el = messagesRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const movedUp = currentTop < lastMessagesScrollTopRef.current - 0.5;
    const isAtBottom = el.scrollHeight - currentTop - el.clientHeight < 24;
    if (movedUp) stickBottomRef.current = false;
    else if (isAtBottom) stickBottomRef.current = true;
    lastMessagesScrollTopRef.current = currentTop;
    setShowScrollDown(!stickBottomRef.current);
  }

  function scrollBottomNow() {
    stickBottomRef.current = true;
    setShowScrollDown(false);
    const el = messagesRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }

  // Короткое сяйво композера после завершения генерации (п.12)
  const prevGeneratingRef = useRef(false);
  useEffect(() => {
    if (prevGeneratingRef.current && !isGenerating) {
      setJustDone(true);
      const t = setTimeout(() => setJustDone(false), 1250);
      return () => clearTimeout(t);
    }
    prevGeneratingRef.current = isGenerating;
    return undefined;
  }, [isGenerating]);

  // Поиск по чату Ctrl+F (п.5): подсветка через CSS Highlight API, навигация Enter/Shift+Enter
  function collectFindRanges(query: string): Range[] {
    const root = messagesRef.current;
    if (!root || !query.trim()) return [];
    const q = query.trim().toLowerCase();
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue || '';
      const lower = text.toLowerCase();
      let from = 0;
      let idx = lower.indexOf(q, from);
      while (idx >= 0) {
        const r = document.createRange();
        r.setStart(node, idx);
        r.setEnd(node, idx + q.length);
        ranges.push(r);
        from = idx + Math.max(1, q.length);
        idx = lower.indexOf(q, from);
      }
    }
    return ranges;
  }

  function gotoFindMatch(idx: number, ranges: Range[] = findRangesRef.current) {
    if (!ranges.length) { setFindCount(0); setFindIndex(0); return; }
    const wrapped = ((idx % ranges.length) + ranges.length) % ranges.length;
    setFindIndex(wrapped);
    setFindCount(ranges.length);
    try {
      const w: any = window as any;
      if (w.CSS?.highlights && typeof w.Highlight === 'function') {
        w.CSS.highlights.set('chat-find', new w.Highlight(...ranges));
        w.CSS.highlights.set('chat-find-current', new w.Highlight(ranges[wrapped]));
      }
    } catch {}
    const el = ranges[wrapped].startContainer.parentElement;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function runFind(query: string, startAt = 0) {
    try {
      const w: any = window as any;
      w.CSS?.highlights?.delete?.('chat-find');
      w.CSS?.highlights?.delete?.('chat-find-current');
    } catch {}
    const ranges = collectFindRanges(query);
    findRangesRef.current = ranges;
    if (!ranges.length) { setFindCount(0); setFindIndex(0); return; }
    gotoFindMatch(startAt, ranges);
  }

  function closeFind() {
    setFindOpen(false);
    setFindQuery('');
    findRangesRef.current = [];
    try {
      const w: any = window as any;
      w.CSS?.highlights?.delete?.('chat-find');
      w.CSS?.highlights?.delete?.('chat-find-current');
    } catch {}
  }

  // Ctrl+F в чате + Esc закрывает lightbox/поиск/picker
  useEffect(() => {
    function onDocKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInputRef.current?.focus(), 30);
        return;
      }
      if (e.key === 'Escape') {
        if (lightboxSrc) setLightboxSrc(null);
        else if (findOpen) closeFind();
        else if (pickerOpen) setPickerOpen(false);
      }
    }
    document.addEventListener('keydown', onDocKey);
    return () => document.removeEventListener('keydown', onDocKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lightboxSrc, findOpen, pickerOpen]);

  // Подсветка поиска не слетает от новых токенов: пересобираем совпадения при изменении ленты
  useEffect(() => {
    if (findOpen && findQuery.trim()) runFind(findQuery, findIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.messages.length, lastMessageContent]);

  // Избранное/недавние модели для picker (п.7), хранятся локально
  function loadModelKeys(storageKey: string): string[] {
    try { const v = JSON.parse(localStorage.getItem(storageKey) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
  }
  const [favModels, setFavModels] = useState<string[]>(() => loadModelKeys('nexus-fav-models'));
  const [recentModels, setRecentModels] = useState<string[]>(() => loadModelKeys('nexus-recent-models'));
  function toggleFavModel(key: string) {
    setFavModels((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [key, ...prev];
      try { localStorage.setItem('nexus-fav-models', JSON.stringify(next)); } catch {}
      return next;
    });
  }
  function pickModel(key: string) {
    props.onModelChange?.(key);
    setRecentModels((prev) => {
      const next = [key, ...prev.filter((k) => k !== key)].slice(0, 6);
      try { localStorage.setItem('nexus-recent-models', JSON.stringify(next)); } catch {}
      return next;
    });
    setPickerOpen(false);
  }
  const currentModelLabel = (modelOptions || []).find((o) => o.key === props.currentModelKey)?.label || 'Модель не выбрана';

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Ctrl+A выделяет только текст этого поля, а не весь текст программы
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.currentTarget.select();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      // Slash-меню открыто: Enter подставляет первую подходящую команду вместо отправки «/…»
      if (input.startsWith('/') && !input.includes('\n')) {
        const q = input.slice(1).toLowerCase();
        const first = (pluginCommands || []).find((c) => {
          const name = (c.slash || c.id).toLowerCase();
          return !q || name.includes(q) || c.title.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q);
        });
        if (first) { setInput(first.prompt); taRef.current?.focus(); return; }
      }
      submitMessage();
    }
  }

  function submitMessage() {
    if (props.onRunPipeline && (props.pipelineMode === 'build' || props.pipelineMode === 'plan')) {
      if (input.trim() || attachments?.length) props.onRunPipeline(input.trim(), props.pipelineMode);
      return;
    }
    // Своё сообщение всегда показываем: даже если пользователь листает историю выше,
    // плавно уезжаем к концу чата (новому сообщению), а дальше ведёт stick-follow.
    stickBottomRef.current = true;
    setShowScrollDown(false);
    requestAnimationFrame(() => {
      const el = messagesRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      setTimeout(() => {
        const el2 = messagesRef.current;
        if (el2 && stickBottomRef.current) el2.scrollTo({ top: el2.scrollHeight, behavior: 'smooth' });
      }, 150);
    });
    onSend();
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
            ? 'Микрофон запрещён: разреши доступ к микрофону для Onix.'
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

  // На пустом чате — только три подсказки (по просьбе пользователя).
  const suggestions: { title: string; prompt: string; icon: React.ReactNode }[] = [
    ...(pluginCommands || [])
      .filter((c) => c.id === 'beta-learning-pipeline' || c.id === 'beta-auto-plugins')
      .map((c) => ({ title: c.title, prompt: c.prompt, icon: c.id === 'beta-learning-pipeline' ? <Brain size={14} /> : <Puzzle size={14} /> })),
    { title: 'Калькулятор на C++', prompt: 'Напиши калькулятор на C++', icon: <Calculator size={14} /> },
  ];

  // OpenCode-стиль slash-меню: «/запрос» в самом начале поля показывает команды плагинов (как /mcps в OpenCode).
  const slashQuery = input.startsWith('/') && !input.includes('\n') ? input.slice(1).toLowerCase() : null;
  const slashCandidates = slashQuery === null
    ? []
    : (pluginCommands || [])
        .filter((c) => {
          const name = (c.slash || c.id).toLowerCase();
          return !slashQuery || name.includes(slashQuery) || c.title.toLowerCase().includes(slashQuery) || (c.description || '').toLowerCase().includes(slashQuery);
        })
        .slice(0, 8);

  function pickSlashCommand(prompt: string) {
    setInput(prompt);
    taRef.current?.focus();
  }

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
          {side.loading && (
            <LiveStatus phase={side.text ? 'пишет ответ' : 'ждёт ответ модели'} modelLabel={side.modelLabel} chars={side.text.length} />
          )}
          {!side.text && side.loading ? null : side.error ? (
            <div style={{ color: '#f2a0a0' }}>Ошибка: {side.error}</div>
          ) : side.text ? (
            <Markdown light={props.theme === 'light'} text={side.text} />
          ) : (
            <div style={{ color: 'var(--text-dim)' }}>Нет ответа</div>
          )}
          {side.usage && <div className="msg-model">{formatUsage(side.usage)}</div>}
        </div>
        <button className="btn compare-best" disabled={!side.text || side.loading} onClick={() => onPickBest?.(result.id, sideKey)}>
          <ThumbsUp size={14} style={{ verticalAlign: -2, marginRight: 5 }} />Лучший ответ
        </button>
      </div>
    );
  }

  const topbarContent = (
      <div className="chat-topbar">
        <span className="chat-topbar-left">
          <button type="button" className={`chip compare-toggle ${hasCompare ? 'active' : ''}`} onClick={() => onToggleCompare?.(!hasCompare)} title="Сравнить две модели бок о бок">
            <Scale size={14} style={{ verticalAlign: -2, marginRight: 5 }} />A/B сравнение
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
        {hasCompare && (
          <span className="chat-topbar-hint small-muted">
            Один вопрос — две модели параллельно (A — выбранная сверху)
          </span>
        )}
        <span className="chat-topbar-right">
          <label className="compare-second-label" title="Напряжение нейросети: глубина рассуждения перед ответом (поддерживается не всеми моделями)">
            <Brain size={14} style={{ verticalAlign: -2, marginRight: 4 }} />Напряжение:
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
            <span className={`status-pill ${chatModelStatusCls || ''}`} title={chatModelStatusMessage || ''}>{chatModelStatusCls === 'ok' ? <CheckCircle2 size={13} style={{ verticalAlign: -2, marginRight: 4 }} /> : chatModelStatusCls === 'err' ? (chatModelStatusText.includes('ключ') || chatModelStatusText.includes('Ключ') ? <KeyRound size={13} style={{ verticalAlign: -2, marginRight: 4 }} /> : <XCircle size={13} style={{ verticalAlign: -2, marginRight: 4 }} />) : chatModelStatusCls === 'warn' ? (chatModelStatusText.startsWith('Проверка отменена') ? <Ban size={13} style={{ verticalAlign: -2, marginRight: 4 }} /> : <AlertTriangle size={13} style={{ verticalAlign: -2, marginRight: 4 }} />) : null}{chatModelStatusText}</span>
          )}
          <button className="btn ghost" style={{ padding: '5px 10px', fontSize: 12 }} disabled={chatAutoPicking} onClick={() => onAutoPickChatModel?.()} title="Проверить модели провайдера и выбрать доступную (как у агентов)">
            {chatAutoPicking ? 'Подбираем...' : <><Search size={14} style={{ verticalAlign: -2, marginRight: 5 }} />Подобрать модель</>}
          </button>
        </span>
      </div>
  );

  return (
    <div className="chat-layout">
      {topbarSlot ? createPortal(topbarContent, topbarSlot) : topbarContent}
      {findOpen && (
        <div className="chat-find-bar">
          <span><Search size={15} /></span>
          <input
            ref={findInputRef}
            value={findQuery}
            placeholder="Поиск по чату…"
            onChange={(e) => { setFindQuery(e.target.value); runFind(e.target.value, 0); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); gotoFindMatch(e.shiftKey ? findIndex - 1 : findIndex + 1); }
              if (e.key === 'Escape') closeFind();
            }}
          />
          <span className="small-muted">{findQuery ? (findCount ? `${findIndex + 1}/${findCount}` : '0/0') : ''}</span>
          <button type="button" className="pane-btn" title="Предыдущее совпадение" onClick={() => gotoFindMatch(findIndex - 1)}><ArrowUp size={13} /></button>
          <button type="button" className="pane-btn" title="Следующее совпадение" onClick={() => gotoFindMatch(findIndex + 1)}><ArrowDown size={13} /></button>
          <button type="button" className="pane-btn" title="Закрыть (Esc)" onClick={closeFind}><X size={13} /></button>
        </div>
      )}
      {chatAutoPicking && (
        <div style={{ padding: '0 24px' }} aria-label="Загрузка моделей">
          <div className="skeleton-line" style={{ width: '45%' }} />
          <div className="skeleton-line" style={{ width: '70%' }} />
        </div>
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
                  <div className="hello" style={{ fontSize: 30 }}><BlurText text="Сравнение моделей A/B" delay={70} /></div>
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
              <div className="hello"><BlurText text="Чем могу помочь?" delay={80} /></div>
              <div className="hello-sub">Начни диалог. Режим Build/Plan можно переключать у кнопки отправки — история этого чата сохранится.</div>
              {noKey && (
                <div className="inline-note warn" style={{ marginBottom: 18, maxWidth: 620 }}>
                  Для провайдера <b>{providerName}</b> не задан API-ключ — будет демо-ответ.{' '}
                  <button className="btn ghost" style={{ padding: '2px 8px', marginLeft: 4 }} onClick={onOpenSettings}>Открыть настройки</button>
                </div>
              )}
              <div className="suggestion-chips">
                {suggestions.map((s) => (
                  <button key={s.title + s.prompt} className="chip" onClick={() => { setInput(s.prompt); taRef.current?.focus(); }}><span className="suggestion-chip-icon">{s.icon}</span>{s.title}</button>
                ))}
              </div>
            </div>
          ) : (
            session.messages.map((m, idx) => (
              <div key={m.id} className={`msg ${m.role === 'user' ? 'user' : 'assistant'}`}>
                <div className="msg-avatar">{m.role === 'user' ? 'Вы' : 'N'}</div>
                <div className="msg-bubble">
                  {m.role === 'user' ? (
                    <>
                      {!!m.attachments?.length && (
                        <div className="msg-attachments">
                          {m.attachments.map((a) => (
                            <img key={a.id} src={a.dataUrl} alt={a.name} title={`${a.name} — клик для увеличения`} onClick={() => setLightboxSrc(a.dataUrl)} />
                          ))}
                        </div>
                      )}
                      {editingId === m.id ? (
                        <div className="msg-edit-box">
                          <textarea value={editingDraft} onChange={(e) => setEditingDraft(e.target.value)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); e.currentTarget.select(); } }} rows={3} autoFocus />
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
                  ) : (
                    <>
                      {isGenerating && idx === session.messages.length - 1 && (
                        <LiveStatus
                          phase={m.content ? 'пишет ответ' : eyePhase === 'reading' ? 'читает сообщение' : 'ждёт ответ модели'}
                          modelLabel={m.model || currentModelLabel}
                          startedAt={m.createdAt}
                          chars={m.content.length}
                        />
                      )}
                      {m.content ? (
                        <Markdown light={props.theme === 'light'} text={m.content} />
                      ) : !isGenerating ? (
                        <div style={{ color: 'var(--text-dim)' }}>Пустой ответ</div>
                      ) : null}
                    </>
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
        <button className="scroll-down-btn" onClick={scrollBottomNow} title="Вниз к последнему сообщению"><ArrowDown size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Вниз</button>
      )}
      <div className="composer-wrap" style={{ flexDirection: 'row', alignItems: 'center' }}>
        {props.onModelChange && (
          <div className="model-picker-wrap">
            <button type="button" className="chip model-picker-btn" onClick={() => setPickerOpen((v) => !v)} title="Быстрый выбор модели: последние, избранное и все модели">
              <Bot size={14} style={{ verticalAlign: -2, marginRight: 5 }} />{currentModelLabel} <ChevronDown size={13} style={{ verticalAlign: -2 }} />
            </button>
            {pickerOpen && (
              <div className="model-picker-pop">
                {(() => {
                  const byKey = new Map((modelOptions || []).map((o) => [o.key, o]));
                  const groups: { title: string; keys: string[] }[] = [
                    { title: 'Избранное', keys: favModels.filter((k) => byKey.has(k)) },
                    { title: 'Недавние', keys: recentModels.filter((k) => byKey.has(k)) },
                    { title: 'Все модели', keys: (modelOptions || []).map((o) => o.key) },
                  ];
                  return groups.map((g) => g.keys.length ? (
                    <div key={g.title}>
                      <div className="model-picker-group">{g.title}</div>
                      {g.keys.map((key) => {
                        const o = byKey.get(key)!;
                        return (
                          <div key={g.title + key} className={`model-picker-item ${key === props.currentModelKey ? 'active' : ''}`} onClick={() => pickModel(key)}>
                            <span>{o.label}</span>
                            <button type="button" className={`model-picker-star ${favModels.includes(key) ? 'on' : ''}`} title="В избранное" onClick={(e) => { e.stopPropagation(); toggleFavModel(key); }}><Star size={13} fill={favModels.includes(key) ? 'currentColor' : 'none'} /></button>
                          </div>
                        );
                      })}
                    </div>
                  ) : null);
                })()}
                {!(modelOptions || []).length && <div className="skeleton-card" />}
              </div>
            )}
          </div>
        )}
        <div className="composer-stack">
        <div className={`composer ${isGenerating ? 'composer-generating' : ''} ${justDone ? 'composer-done' : ''}`}>
          <div className={`composer-attachments ${attachments?.length ? 'has-items' : ''}`} aria-hidden={!attachments?.length}>
            {(attachments || []).map((a) => (
              <span key={a.id} className="composer-att">
                <img src={a.dataUrl} alt={a.name} title={`${a.name} — клик для увеличения`} onClick={() => setLightboxSrc(a.dataUrl)} />
                <span className="composer-att-name">{a.name}</span>
                <button type="button" title="Убрать" onClick={() => onAttachmentsChange?.((attachments || []).filter((x) => x.id !== a.id))}><X size={12} /></button>
              </span>
            ))}
          </div>
          {slashQuery !== null && (
            <div className="mention-dropdown slash-dropdown">
              {slashCandidates.length ? slashCandidates.map((c) => (
                <button key={c.id} type="button" className="mention-item" onMouseDown={(e) => { e.preventDefault(); pickSlashCommand(c.prompt); }}>
                  /{c.slash || c.id} — {c.description || c.title}
                </button>
              )) : (
                <div className="mention-item">Нет совпадений</div>
              )}
            </div>
          )}
          <div className="composer-row">
            <input ref={fileRef} type="file" accept="image/*,.txt,.log,.md,.json,.yaml,.yml,.csv" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
            <button type="button" className="send-btn ghost-btn" title="Прикрепить картинку" onClick={() => fileRef.current?.click()}><Paperclip size={16} /></button>
            <button type="button" className={`send-btn ghost-btn ${listening ? 'listening' : ''}`} title={listening ? 'Остановить запись' : 'Голосовой ввод'} onClick={toggleVoice}><Mic size={16} /></button>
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
                <button type="button" className="send-btn stop" onClick={onStop} title="Остановить"><span className="send-icon"><Square size={13} /></span></button>
              ) : (
                <>
                  {props.onRunPipeline && props.pipelineMode && props.pipelineMode !== 'chat' && (
                    <div className="agent-mode-dropdown" ref={modeMenuRef}>
                      <button
                        type="button"
                        className="agent-mode-trigger"
                        aria-haspopup="menu"
                        aria-expanded={modeMenuOpen}
                        onClick={() => setModeMenuOpen((open) => !open)}
                      >
                        {props.pipelineMode === 'plan' ? 'Plan' : 'Build'} <span aria-hidden="true">⌄</span>
                      </button>
                      {modeMenuOpen && (
                        <div className="agent-mode-menu" role="menu" aria-label="Режим агента">
                          {(['build', 'plan'] as const).map((mode) => (
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={props.pipelineMode === mode}
                              className={props.pipelineMode === mode ? 'selected' : ''}
                              key={mode}
                              onClick={() => { props.onPipelineModeChange?.(mode); setModeMenuOpen(false); }}
                            >
                              {mode === 'build' ? 'Build' : 'Plan'}
                              {props.pipelineMode === mode && <span aria-hidden="true"><Check size={14} /></span>}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <button type="button" className="send-btn" onClick={submitMessage} disabled={!input.trim() && !(attachments?.length)} title="Отправить"><span className="send-icon"><SendHorizontal size={16} /></span></button>
                </>
              )}
            </div>
          </div>
          {input.length > 0 && (
            <div className="composer-char-count">
              <span>{input.length} симв.</span>
              <span>·</span>
              <span>{input.trim().split(/\s+/).filter(Boolean).length} слов</span>
            </div>
          )}
          {voiceError && (
            <div className="composer-hint focused">
              <span className="voice-error-text"><Mic size={13} style={{ verticalAlign: -2, marginRight: 4 }} />{voiceError}</span>
            </div>
          )}
        </div>
        </div>
      </div>
      {lightboxSrc && (
        <div className="lightbox-overlay" onClick={() => setLightboxSrc(null)} title="Клик — закрыть">
          <img src={lightboxSrc} alt="Увеличенное изображение" />
        </div>
      )}
    </div>
  );
}
