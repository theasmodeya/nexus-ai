import React, { useEffect, useRef, useState } from 'react';
import type * as monacoTypes from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

// Явная настройка воркеров Monaco (иначе редактор работает без воркеров
// на главном потоке и теряет часть функций TS/JSON/CSS/HTML).
if (typeof window !== 'undefined') {
  const g = window as any;
  if (!g.MonacoEnvironment) {
    g.MonacoEnvironment = {
      getWorker(_workerId: string, label: string) {
        if (label === 'json') return new jsonWorker();
        if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
        if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
        if (label === 'typescript' || label === 'javascript') return new tsWorker();
        return new editorWorker();
      },
    };
  }
}
import { Attachment, ChatSession, PipelineKind, PipelineRun, PipelineStageResult, ProjectFileEntry } from '../types';
import { MAX_ATTACHMENTS_PER_MESSAGE, filesToAttachments } from '../lib/attachments';
import { startStickFollow } from '../lib/scrollFollow';
import { copyTextToClipboard, formatUsage, LiveStatus } from './ChatView';
import Markdown, { CodeBlock } from './Markdown';

function MonacoCodeEditor(props: { value: string; language: string; theme?: string; fontSize?: number; onChange: (v: string) => void }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monacoTypes.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monacoTypes | null>(null);
  const onChangeRef = useRef(props.onChange);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    onChangeRef.current = props.onChange;
  }, [props.onChange]);

  useEffect(() => {
    if (!hostRef.current) return;
    let cancelled = false;
    let editor: monacoTypes.editor.IStandaloneCodeEditor | null = null;
    let sub: { dispose: () => void } | null = null;
    (async () => {
      // Ленивая загрузка: Monaco (~5 МБ) не попадает в главный чанк приложения,
      // а подгружается только при открытии редактора кода.
      const monaco = await import('monaco-editor');
      if (cancelled || !hostRef.current) return;
      monacoRef.current = monaco;
      editor = monaco.editor.create(hostRef.current, {
        value: props.value,
        language: props.language,
        theme: props.theme || 'vs-dark',
        minimap: { enabled: false },
        fontSize: props.fontSize || 13,
        automaticLayout: true,
        scrollBeyondLastLine: false,
        padding: { top: 12 },
      });
      editorRef.current = editor;
      sub = editor.onDidChangeModelContent(() => {
        if (editor) onChangeRef.current(editor.getValue());
      });
      setReady(true);
    })();
    return () => {
      cancelled = true;
      sub?.dispose();
      editor?.dispose();
      editorRef.current = null;
      monacoRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel();
    if (model && model.getLanguageId() !== props.language) {
      monaco.editor.setModelLanguage(model, props.language);
    }
    if (editor.getValue() !== props.value) {
      editor.setValue(props.value);
    }
  }, [props.value, props.language, ready]);

  useEffect(() => {
    monacoRef.current?.editor.setTheme(props.theme || 'vs-dark');
  }, [props.theme]);

  useEffect(() => {
    editorRef.current?.updateOptions({ fontSize: props.fontSize || 13 });
  }, [props.fontSize]);

  return <div ref={hostRef} style={{ height: '100%', width: '100%' }} />;
}
function statusIcon(s: PipelineStageResult['status']) {
  if (s === 'done') return '✅';
  if (s === 'running') return '⏳';
  if (s === 'error') return '⚠️';
  if (s === 'skipped') return '⏭️';
  if (s === 'cancelled') return '🛑';
  return '•';
}

function statusLabel(s: PipelineStageResult['status']) {
  if (s === 'done') return 'Готово';
  if (s === 'running') return 'Работает...';
  if (s === 'error') return 'Ошибка (использован fallback)';
  if (s === 'skipped') return 'Пропущен';
  if (s === 'cancelled') return 'Отменено';
  return 'Ожидание';
}

function StageCard({ stage, markdown, light }: { stage: PipelineStageResult; markdown?: boolean; light?: boolean }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className={`stage-card ${stage.status}`}>
      <div className="stage-card-head" onClick={() => setOpen((v) => !v)}>
        <div className="stage-card-left">
          <span className="stage-status-icon">{statusIcon(stage.status)}</span>
          <div>
            <div className="stage-title">{stage.label}</div>
            <div className="stage-meta">
              <span className={`stage-pill ${stage.status}`}>{statusLabel(stage.status)}</span>
              <span className="stage-model">
                {stage.provider} / {stage.model}
                {stage.startedAt && stage.finishedAt ? ` · ${(((stage.finishedAt - stage.startedAt) / 1000).toFixed(1))} с` : ''}
                {stage.usage?.totalTokens ? ` · ~${stage.usage.totalTokens.toLocaleString('ru-RU')} ток.` : ''}
                {stage.usage?.costUsd !== undefined ? ` · $${stage.usage.costUsd < 0.01 ? stage.usage.costUsd.toFixed(4) : stage.usage.costUsd.toFixed(3)}` : ''}
              </span>
            </div>
          </div>
        </div>
        <button className="stage-toggle">{open ? (markdown ? 'Скрыть план ▴' : 'Скрыть код ▴') : (markdown ? 'Показать план ▾' : 'Показать код ▾')}</button>
      </div>
      {stage.notes && <div className="stage-notes">{stage.notes}</div>}
      {open && (
        <div className="stage-code">
          {!!stage.output && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <button className="pane-btn" title="Скопировать код этапа" onClick={async () => {
                const ok = await copyTextToClipboard(stage.output);
                if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1400); }
              }}>
                {copied ? '✓ Скопировано' : '⧉ Копировать'}
              </button>
            </div>
          )}
          {stage.output ? (
            markdown ? (
              <div className="stage-markdown"><Markdown text={stage.output} light={light} /></div>
            ) : (
              <CodeBlock light={light} language={guessLang(stage.output)} noCopy>{stage.output}</CodeBlock>
            )
          ) : (
            <div className="stage-empty">{markdown ? 'План пока не готов...' : 'Код пока не готов...'}</div>
          )}
        </div>
      )}
    </div>
  );
}

function guessLang(code: string): string {
  if (/using System|namespace |Console\.WriteLine/.test(code)) return 'csharp';
  if (/#include|std::|cout|cin/.test(code)) return 'cpp';
  if (/def |import |print\(|if __name__/.test(code)) return 'python';
  return 'text';
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}

function PipelineCard({ run, onImplementPlan, theme }: { run: PipelineRun; onImplementPlan?: (run: PipelineRun) => void; theme?: string }) {
  const isPlan = run.kind === 'plan';
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (run.status !== 'running') return;
    const id = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(id);
  }, [run.status]);
  const finishedCount = run.stages.filter((s) => ['done', 'error', 'cancelled', 'skipped'].includes(s.status)).length;
  const progressPct = run.stages.length ? Math.round((finishedCount / run.stages.length) * 100) : 0;
  const endTs = run.status === 'running' ? nowTick : Math.max(run.createdAt, ...run.stages.map((s) => s.finishedAt || run.createdAt));
  const elapsed = formatElapsed(endTs - run.createdAt);
  return (
    <div className="pipeline-card">
      <div className="pipeline-card-head">
        <div>
          <div className="pipeline-title">{isPlan ? '📐 План' : '🔨 Конвейер'}: {run.fileName}</div>
          <div className="pipeline-sub">Задача: {run.task}</div>
        </div>
        <div className={`pipeline-badge ${run.status}`}>
          {run.status === 'running' ? 'В работе...' : run.status === 'done' ? 'Готово' : run.status === 'cancelled' ? 'Отменено' : 'Ошибка'}
        </div>
      </div>
      <div className="pipeline-progress">
        <div className="pipeline-progress-bar"><span style={{ width: `${progressPct}%` }} /></div>
        <span className="pipeline-progress-text">⏱ {elapsed} · этапов готово: {finishedCount}/{run.stages.length}</span>
      </div>
      <div className="pipeline-stages">
        {run.stages.map((s) => (
          <StageCard key={s.agentKey || s.role} stage={s} markdown={isPlan} light={theme === 'light'} />
        ))}
      </div>
      {run.status === 'cancelled' && (
        <div className="pipeline-final-note cancelled-note">
          🛑 <b>Конвейер остановлен пользователем.</b> Финальный файл не записан.
        </div>
      )}
      {run.status === 'done' && isPlan && (
        <div className="pipeline-final-note">
          📐 <b>План готов и записан в <code>{run.fileName}</code>. Код не изменялся</b> (режим Plan).
          {onImplementPlan && (
            <button className="btn primary" style={{ marginLeft: 10, padding: '6px 14px', fontSize: 12 }} onClick={() => onImplementPlan(run)}>
              ▶ Реализовать план
            </button>
          )}
        </div>
      )}
      {run.status === 'done' && !isPlan && (
        <div className="pipeline-final-note">
          💾 <b>Финальный код записан в файл <code>{run.fileName}</code></b> (взят результат этапа «Исправлятор»{run.stages.some(s=>s.role==='fixer' && s.status==='skipped') ? ', или последнего выполненного этапа' : ''}).
        </div>
      )}
    </div>
  );
}

export default function AgentView(props: {
  session: ChatSession | null;
  agentInput: string;
  setAgentInput: (v: string) => void;
  pipelineMode: PipelineKind;
  onPipelineModeChange: (mode: PipelineKind) => void;
  onRun: () => void;
  onStopPipeline?: () => void;
  busy: boolean;
  runs: PipelineRun[];
  openFiles: { name: string; content: string; lang: string; diskPath?: string }[];
  activeFile: { name: string; content: string; lang: string; diskPath?: string } | undefined;
  projectRoot?: string | null;
  projectFiles?: ProjectFileEntry[];
  onPickProject?: () => void;
  onOpenProjectFile?: (rel: string) => void;
  onEditorChange?: (name: string, content: string) => void;
  onRunFile?: (stdinText: string) => void;
  attachments?: Attachment[];
  onAttachmentsChange?: (atts: Attachment[]) => void;
  onImplementPlan?: (run: PipelineRun) => void;
  lastBackup?: { rel: string; backupRel: string } | null;
  onRollback?: () => void;
  gitEntries?: { path: string; code: string }[];
  gitIsRepo?: boolean;
  onRefreshGit?: () => void;
  onGitFileClick?: (rel: string) => void;
  gitDraft?: string;
  onGitDraftChange?: (v: string) => void;
  onGitCommit?: () => void;
  onGitGenerateMessage?: () => void;
  onSearchProject?: (query: string) => Promise<{ path: string; line: number; text: string }[]>;
  theme?: string;
  editorFontSize?: number;
  zenMode?: boolean;
  onCloseFile?: (name: string) => void;
  selectedFileName: string;
  setSelectedFileName: (n: string) => void;
  terminalLines: string[];
  onExport: () => void;
  exportEnabled: boolean;
  pluginCommands?: { id: string; title: string; prompt: string; slash?: string; description?: string }[];
  onOpenAgents: () => void;
}) {
  const { session, agentInput, setAgentInput, pipelineMode, onPipelineModeChange, onRun, onStopPipeline, busy, runs, openFiles, activeFile, selectedFileName, setSelectedFileName, terminalLines, onExport, exportEnabled, pluginCommands, onOpenAgents, projectRoot, projectFiles, onPickProject, onOpenProjectFile, onEditorChange, onRunFile, attachments, onAttachmentsChange, onImplementPlan, lastBackup, onRollback, gitEntries, gitIsRepo, onRefreshGit, onGitFileClick, gitDraft, onGitDraftChange, onGitCommit, onGitGenerateMessage, onSearchProject, theme, editorFontSize, zenMode, onCloseFile } = props;
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{ path: string; line: number; text: string }[]>([]);
  const [searching, setSearching] = useState(false);
  async function runProjectSearch() {
    if (!searchQuery.trim() || !onSearchProject) return;
    setSearching(true);
    try {
      const res = await onSearchProject(searchQuery.trim());
      setSearchResults(res || []);
    } finally {
      setSearching(false);
    }
  }
  const agentFileRef = useRef<HTMLInputElement | null>(null);
  const [htmlPreview, setHtmlPreview] = useState(false);
  useEffect(() => { setHtmlPreview(false); }, [selectedFileName]);
  const [runInput, setRunInput] = useState('');
  const monacoLanguage = (activeFile?.lang || 'cpp') === 'bash' ? 'shell' : activeFile?.lang || 'cpp';
  const isPlan = pipelineMode === 'plan';
  const endRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const stickFeedRef = useRef(true);
  const termRef = useRef<HTMLDivElement | null>(null);
  const stickTermRef = useRef(true);

  const [leftW, setLeftW] = useState(240);
  const [rightW, setRightW] = useState(460);
  const [terminalH, setTerminalH] = useState(200);
  const [hideLeft, setHideLeft] = useState(false);
  const [hideRight, setHideRight] = useState(false);
  const effectiveHideLeft = hideLeft || !!zenMode;
  const effectiveHideRight = hideRight || !!zenMode;
  const [hideTerminal, setHideTerminal] = useState(false);

  const [showFeedDown, setShowFeedDown] = useState(false);
  // Плавное следование за низом (как в OpenCode): пока пользователь у низа,
  // лента мягко подплывает к новому выводу; прокрутил вверх — вид не дёргаем.
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    return startStickFollow(el, () => stickFeedRef.current);
  }, []);
  useEffect(() => {
    if (!hideTerminal && stickTermRef.current) termRef.current?.scrollTo({ top: termRef.current.scrollHeight });
  }, [terminalLines.length, hideTerminal]);

  function handleFeedScroll() {
    const el = feedRef.current;
    if (!el) return;
    stickFeedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    setShowFeedDown(!stickFeedRef.current);
  }
  function scrollFeedBottomNow() {
    stickFeedRef.current = true;
    setShowFeedDown(false);
    // Дальше плавно ведёт следящая анимация (startStickFollow выше)
  }
  function handleTermScroll() {
    const el = termRef.current;
    if (!el) return;
    stickTermRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Shift+Tab — переключатель Build/Plan как в OpenCode (не во время работы конвейера)
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      if (!busy) onPipelineModeChange(isPlan ? 'build' : 'plan');
      return;
    }
    // Ctrl+A выделяет только текст этого поля, а не весь текст программы
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.currentTarget.select();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      // Slash-меню открыто: Enter подставляет первую подходящую команду вместо запуска конвейера
      if (agentInput.startsWith('/') && !agentInput.includes('\n')) {
        const q = agentInput.slice(1).toLowerCase();
        const first = (pluginCommands || []).find((c) => {
          const name = (c.slash || c.id).toLowerCase();
          return !q || name.includes(q) || c.title.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q);
        });
        if (first) { setAgentInput(first.prompt); return; }
      }
      if (!busy) onRun();
    }
  }

  function startColResize(which: 'left' | 'right', e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const start = which === 'left' ? leftW : rightW;
    const onMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      if (which === 'left') {
        setLeftW(Math.min(520, Math.max(160, start + delta)));
        if (hideLeft) setHideLeft(false);
      } else {
        // dragging handle left increases right panel width
        setRightW(Math.min(900, Math.max(280, start - delta)));
        if (hideRight) setHideRight(false);
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function startTerminalResize(e: React.MouseEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = terminalH;
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY;
      setTerminalH(Math.min(600, Math.max(80, startH + delta)));
      if (hideTerminal) setHideTerminal(false);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  // На пустом экране агента — только три подсказки (по просьбе пользователя).
  const samples: { title: string; prompt: string }[] = [
    { title: '💡 Объясни код простыми словами', prompt: 'Объясни код простыми словами' },
    { title: '🧮 Напиши калькулятор на C++', prompt: 'Напиши калькулятор на C++' },
    ...(pluginCommands || [])
      .filter((c) => c.id === 'beta-auto-plugins' || c.title.includes('Авто-плагины'))
      .map((c) => ({ title: c.title, prompt: c.prompt })),
  ];

  // @-упоминания файлов проекта в задаче: автодополнение по файлам открытой папки.
  const mentionMatch = agentInput.match(/(?:^|\s)@([^\s@]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates = mentionQuery === null
    ? []
    : (projectFiles || [])
        .filter((f) => !f.isDir)
        .filter((f) => !mentionQuery || f.path.toLowerCase().includes(mentionQuery) || f.name.toLowerCase().includes(mentionQuery))
        .slice(0, 8);

  function pickMention(rel: string) {
    const idx = agentInput.lastIndexOf('@');
    if (idx < 0) return;
    setAgentInput(agentInput.slice(0, idx) + '@' + rel + ' ');
  }

  // OpenCode-стиль slash-меню: «/запрос» в самом начале поля показывает команды плагинов (как /mcps в OpenCode).
  const slashQuery = agentInput.startsWith('/') && !agentInput.includes('\n') ? agentInput.slice(1).toLowerCase() : null;
  const slashCandidates = slashQuery === null
    ? []
    : (pluginCommands || [])
        .filter((c) => {
          const name = (c.slash || c.id).toLowerCase();
          return !slashQuery || name.includes(slashQuery) || c.title.toLowerCase().includes(slashQuery) || (c.description || '').toLowerCase().includes(slashQuery);
        })
        .slice(0, 8);

  function pickSlashCommand(prompt: string) {
    setAgentInput(prompt);
  }

  async function addAgentFiles(files: FileList | File[] | null) {
    if (!files) return;
    const list = Array.from(files as ArrayLike<File>);
    const images = list.filter((f) => f.type.startsWith('image/'));
    if (images.length && onAttachmentsChange) {
      const atts = await filesToAttachments(images);
      if (atts.length) onAttachmentsChange([...(attachments || []), ...atts].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
    }
    let texts = '';
    for (const f of list) {
      if (f.type.startsWith('image/') || f.size > 512 * 1024) continue;
      try {
        const t = await f.text();
        texts += `\n\n--- файл: ${f.name} ---\n${t.slice(0, 8000)}`;
      } catch {}
    }
    if (texts) setAgentInput(agentInput + texts);
  }

  return (
    <div className="agent-layout">
      {!effectiveHideLeft && (
        <div className="agent-left" style={{ width: leftW, minWidth: leftW }}>
          <div className="pane-header">
            <span>ПРОЕКТ</span>
            <div className="pane-header-actions">
              <button className="pane-btn" title={projectRoot || 'Открыть папку проекта на диске'} onClick={() => onPickProject?.()}>
                📂 {projectRoot ? projectRoot.split(/[\\/]/).filter(Boolean).pop() : 'Папка'}
              </button>
              <button className="pane-btn" title="Скрыть панель" onClick={() => setHideLeft(true)}>«</button>
            </div>
          </div>
          <div className="file-tree">
            {projectRoot && (
              <div className="tree-group" style={{ marginBottom: 10 }}>
                <div className="tree-folder" title={projectRoot}>📁 {projectRoot.split(/[\\/]/).filter(Boolean).pop()}</div>
                <div className="tree-files">
                  {(projectFiles || []).map((f) =>
                    f.isDir ? (
                      <div key={f.path} className="tree-file" style={{ cursor: 'default', opacity: 0.75 }}>
                        <span className="file-icon">📁</span><span className="file-name">{f.path}</span>
                      </div>
                    ) : (
                      <button key={f.path} className={`tree-file ${f.path === selectedFileName ? 'active' : ''}`} onClick={() => onOpenProjectFile?.(f.path)}>
                        <span className="file-icon">{f.path.endsWith('.py') ? '🐍' : f.path.endsWith('.cs') ? '#️⃣' : f.path.endsWith('.md') ? '📐' : '⚙️'}</span>
                        <span className="file-name">{f.path}</span>
                      </button>
                    )
                  )}
                  {(projectFiles || []).length === 0 && <div className="small-muted" style={{ padding: '4px 10px' }}>Файлов кода не найдено</div>}
                </div>
              </div>
            )}
            {projectRoot && (
              <div className="tree-group" style={{ marginTop: 6 }}>
                <div className="tree-folder">
                  🔎 Поиск по проекту
                </div>
                <div style={{ display: 'flex', gap: 6, padding: '2px 8px 6px' }}>
                  <input
                    className="input"
                    style={{ flex: 1, padding: '7px 9px', fontSize: 12 }}
                    placeholder="Текст, например: calculator"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void runProjectSearch(); }}
                  />
                  <button className="btn" style={{ padding: '6px 10px', fontSize: 12 }} disabled={searching || !searchQuery.trim()} onClick={() => void runProjectSearch()}>
                    {searching ? '…' : 'Найти'}
                  </button>
                </div>
                {searchResults.map((r) => (
                  <button key={r.path} className="tree-file" title={`${r.path}:${r.line}`} onClick={() => onOpenProjectFile?.(r.path)}>
                    <span className="file-icon">⌕</span>
                    <span className="file-name">{r.path}:{r.line} — {r.text}</span>
                  </button>
                ))}
              </div>
            )}
            {projectRoot && (
              <div className="tree-group" style={{ marginTop: 6 }}>
                <div className="tree-folder" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>⎇ Git</span>
                  <button className="pane-btn" title="Обновить статус" onClick={() => onRefreshGit?.()}>↻</button>
                </div>
                {!gitIsRepo ? (
                  <div className="small-muted" style={{ padding: '2px 10px 6px' }}>Не git-репозиторий (или git не установлен)</div>
                ) : (
                  <>
                    {(gitEntries || []).length === 0 && <div className="small-muted" style={{ padding: '2px 10px 6px' }}>Изменений нет</div>}
                    {(gitEntries || []).map((g) => (
                      <button key={g.path} className="tree-file" title="Показать diff в терминале" onClick={() => onGitFileClick?.(g.path)}>
                        <span className={`git-code git-code-${g.code.replace(/\s/g, '') || '?'}`}>{g.code}</span>
                        <span className="file-name">{g.path}</span>
                      </button>
                    ))}
                    <div style={{ padding: '8px 8px 4px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <input className="input" placeholder="Сообщение коммита" value={gitDraft || ''} onChange={(e) => onGitDraftChange?.(e.target.value)} style={{ fontSize: 12, padding: '7px 9px' }} />
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn ghost" style={{ padding: '5px 10px', fontSize: 11 }} onClick={() => onGitGenerateMessage?.()}>✨ Сообщение от ИИ</button>
                        <button className="btn primary" style={{ padding: '5px 12px', fontSize: 11 }} disabled={!(gitDraft || '').trim()} onClick={() => onGitCommit?.()}>Commit</button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="tree-group">
              <div className="tree-folder">📁 nexus-workspace</div>
              <div className="tree-files">
                {openFiles.map((f) => (
                  <button key={f.name} className={`tree-file ${f.name === selectedFileName ? 'active' : ''}`} onClick={() => setSelectedFileName(f.name)}>
                    <span className="file-icon">{f.name.endsWith('.md') ? '📐' : f.lang === 'python' ? '🐍' : f.lang === 'csharp' ? '#️⃣' : '⚙️'}</span>
                    <span className="file-name">{f.name}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="tree-hint">
              {isPlan
                ? 'Режим Plan: агент только анализирует задачу и составляет план в plan.md. Файлы кода не изменяются.'
                : 'Файлы создаются виртуально внутри приложения. Финальный код записывается после этапа «Исправлятор».'}
            </div>
            <button className="btn ghost" style={{ margin: '10px 10px 0', width: 'calc(100% - 20px)' }} onClick={onOpenAgents}>
              ⚙ Настроить агентов
            </button>
          </div>
        </div>
      )}
      {!effectiveHideLeft && <div className="resize-handle resize-handle-v" onMouseDown={(e) => startColResize('left', e)} title="Потяни, чтобы изменить ширину" />}

      <div className="agent-center">
        <div className="pane-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {effectiveHideLeft && !zenMode && <button className="pane-btn" title="Показать проект" onClick={() => setHideLeft(false)}>☰</button>}
            <span>ЧАТ АГЕНТА</span>
            <span className="pane-sub">{isPlan ? 'план справа, код не меняется' : 'конвейер — справа →'}</span>
          </div>
          <div className="pipeline-mode-switch pipeline-mode-switch--pill" role="tablist" aria-label="Режим агента">
            <span className="pipeline-mode-pill" data-side={isPlan ? 'plan' : 'build'} aria-hidden="true" />
            <button
              role="tab"
              aria-selected={!isPlan}
              className={`pipeline-mode-btn ${!isPlan ? 'active' : ''}`}
              disabled={busy}
              title="Build: агент пишет и исправляет код, финальный код попадает в файл (Shift+Tab)"
              onClick={() => onPipelineModeChange('build')}
            >
              🔨 Build
            </button>
            <button
              role="tab"
              aria-selected={isPlan}
              className={`pipeline-mode-btn ${isPlan ? 'active plan' : ''}`}
              disabled={busy}
              title="Plan: только анализ и план, код не меняется (Shift+Tab)"
              onClick={() => onPipelineModeChange('plan')}
            >
              📐 Plan
            </button>
          </div>
          <div className="pane-header-actions">
            {effectiveHideRight && !zenMode && <button className="pane-btn" title="Показать файл/терминал" onClick={() => setHideRight(false)}>Панель файла »</button>}
          </div>
        </div>

        <div className="agent-chat-messages" ref={feedRef} onScroll={handleFeedScroll}>
          {!session || session.messages.length === 0 ? (
            <div className="agent-empty">
              <div className="agent-empty-title">{isPlan ? 'Режим Plan 📐' : 'Режим Build 🔨'}</div>
              {isPlan ? (
                <div className="agent-empty-text">
                  Агент <b>ничего не меняет в коде</b> — только работает по цепочке из 3 нейросетей:
                  <ol>
                    <li><b>🔍 Аналитик</b> — разбирает задачу, требования и риски</li>
                    <li><b>📐 Архитектор плана</b> — составляет пошаговый план (файлы, функции, проверки)</li>
                    <li><b>🧐 Проверяющий план</b> — исправляет пропуски и добавляет открытые вопросы</li>
                  </ol>
                  Готовый план попадёт в файл <b>plan.md</b>. Код при этом не изменяется — для реализации потом переключись в Build.
                </div>
              ) : (
                <div className="agent-empty-text">
                  Напиши задачу — и запустится цепочка из 3 нейросетей:
                  <ol>
                    <li><b>Кодировщик</b> — пишет черновик кода</li>
                    <li><b>Проверяющий</b> — улучшает и упрощает</li>
                    <li><b>Исправлятор</b> — чинит ошибки</li>
                  </ol>
                  После этого финальный код попадёт в файл. Язык определяется по задаче: <b>C++</b>, <b>C#</b>, <b>Python</b>, <b>HTML</b>, <b>JavaScript</b>, <b>TypeScript</b>, <b>Bash</b>, <b>Rust</b>, <b>Go</b>, <b>Java</b>.
                </div>
              )}
              <div className="suggestion-chips" style={{ justifyContent: 'flex-start' }}>
                {samples.map((s) => (
                  <button key={s.title + s.prompt} className="chip" onClick={() => setAgentInput(s.prompt)}>{s.title}</button>
                ))}
              </div>
            </div>
          ) : (
            <div className="chat-messages-inner">
              {session.messages.map((m, idx) => (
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
                        <div>{m.content}</div>
                      </>
                    ) : (
                      <>
                        {busy && idx === session.messages.length - 1 && (
                          <LiveStatus
                            phase={m.content ? 'пишет ответ' : 'ждёт ответ модели'}
                            modelLabel={m.model}
                            startedAt={m.createdAt}
                            chars={m.content.length}
                          />
                        )}
                        {m.content ? (
                          <Markdown text={m.content} light={theme === 'light'} />
                        ) : !busy ? (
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
                  </div>
                </div>
              ))}
            </div>
          )}
          <div ref={endRef} />
        </div>
        {showFeedDown && (
          <button type="button" className="agent-scroll-down-btn" onClick={scrollFeedBottomNow} title="Вниз к последнему сообщению">↓ Вниз</button>
        )}

        <div className={`agent-composer ${busy ? 'composer-generating' : ''}`}>
          <div className={`composer-attachments ${attachments?.length ? 'has-items' : ''}`} aria-hidden={!attachments?.length}>
            {(attachments || []).map((a) => (
              <span key={a.id} className="composer-att">
                <img src={a.dataUrl} alt={a.name} />
                <span className="composer-att-name">{a.name}</span>
                <button type="button" title="Убрать" onClick={() => onAttachmentsChange?.((attachments || []).filter((x) => x.id !== a.id))}>✕</button>
              </span>
            ))}
          </div>
          {mentionCandidates.length > 0 && (
            <div className="mention-dropdown">
              {mentionCandidates.map((f) => (
                <button key={f.path} className="mention-item" onMouseDown={(e) => { e.preventDefault(); pickMention(f.path); }}>
                  📄 {f.path}
                </button>
              ))}
            </div>
          )}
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
          <div className="agent-composer-row-top">
            <input ref={agentFileRef} type="file" accept="image/*,.txt,.log,.md,.json,.yaml,.yml,.csv" multiple hidden onChange={(e) => { void addAgentFiles(e.target.files); e.target.value = ''; }} />
            <button className="btn ghost" style={{ padding: '6px 10px' }} title="Прикрепить картинку (или вставь Ctrl+V в поле задачи)" onClick={() => agentFileRef.current?.click()}>📎</button>
            <textarea
              value={agentInput}
              onChange={(e) => setAgentInput(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={(e) => { if (e.clipboardData?.files?.length) { e.preventDefault(); void addAgentFiles(e.clipboardData.files); } }}
              placeholder={isPlan ? 'Опиши задачу для планирования... Например: Составь план калькулятора на C++. Файл проекта — через @' : 'Опиши задачу для агента... Например: Сделай калькулятор на C++. Файл проекта — через @ (подставится его содержимое)'}
              rows={2}
              style={{ flex: 1 }}
            />
          </div>
          <div className="agent-composer-row">
            <span className="composer-note">{isPlan ? 'Plan: только анализ и план в plan.md, код не меняется' : 'Агент сам выберет язык по задаче · @файл подставит его содержимое в промпт'}</span>
            {busy && onStopPipeline ? (
              <button className="btn stop-btn" onClick={onStopPipeline}>
                ■ Остановить
              </button>
            ) : (
              <button
                className="btn primary"
                onClick={() => {
                  if (!agentInput.trim()) {
                    setAgentInput('Составь план: ');
                    return;
                  }
                  onRun();
                }}
                disabled={busy}
              >
                {busy ? (isPlan ? 'План строится...' : 'Конвейер работает...') : (isPlan ? 'Составить план' : 'Запустить конвейер')}
              </button>
            )}
          </div>
        </div>
      </div>

      {!effectiveHideRight && <div className="resize-handle resize-handle-v" onMouseDown={(e) => startColResize('right', e)} title="Потяни, чтобы изменить ширину" />}
      {!effectiveHideRight && (
        <div className="agent-right" style={{ width: rightW, minWidth: rightW }}>
          <div className="pane-header">
            <span>КОНВЕЙЕР</span>
            <span className="pane-sub">{runs.length ? `запусков: ${runs.length}` : 'этапы появятся после запуска'}</span>
          </div>
          <div className="conveyor-feed">
            {runs.length === 0 ? (
              <div className="conveyor-empty">
                <div className="conveyor-empty-title">{isPlan ? '📐 План: три нейросети ждут запуска' : '🔨 Конвейер: три нейросети ждут запуска'}</div>
                <div className="conveyor-stages">
                  {(isPlan
                    ? [
                        { icon: '🔍', title: 'Аналитик', sub: 'разбирает задачу и риски' },
                        { icon: '📐', title: 'Архитектор плана', sub: 'составляет пошаговый план' },
                        { icon: '🧐', title: 'Проверяющий план', sub: 'исправляет пропуски' },
                      ]
                    : [
                        { icon: '🔍', title: 'Кодировщик', sub: 'пишет черновик кода' },
                        { icon: '🔍', title: 'Проверяющий', sub: 'улучшает и проверяет' },
                        { icon: '🔧', title: 'Исправляющий', sub: 'чинит ошибки' },
                      ]).map((s) => (
                    <div key={s.title} className="conveyor-stage-card">
                      <span className="conveyor-stage-icon">{s.icon}</span>
                      <div>
                        <div className="conveyor-stage-title">{s.title}</div>
                        <div className="conveyor-stage-sub">{s.sub}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="small-muted" style={{ padding: '8px 4px', lineHeight: 1.6 }}>Запусти задачу в чате слева — этапы появятся здесь автоматически.</div>
              </div>
            ) : (
              runs.slice().reverse().map((run) => (
                <PipelineCard key={run.id} run={run} onImplementPlan={onImplementPlan} theme={theme} />
              ))
            )}
          </div>
          <div className="pane-header">
            <span>ФАЙЛ</span>
            <div className="pane-header-actions">
              <span className="pane-sub">{activeFile?.name}</span>
              {exportEnabled && <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 11 }} onClick={onExport}>Скачать</button>}
              <button className="pane-btn" title="Скрыть панель файла" onClick={() => setHideRight(true)}>»</button>
            </div>
          </div>
          <div className="file-tabs">
            {openFiles.map((f) => (
              <button key={f.name} className={`file-tab ${f.name === selectedFileName ? 'active' : ''}`} onClick={() => setSelectedFileName(f.name)}>
                <span className="file-tab-name">{f.name}</span>
                {onCloseFile && (
                  <span
                    className="file-tab-close"
                    title={`Закрыть ${f.name}`}
                    onClick={(e) => { e.stopPropagation(); onCloseFile(f.name); }}
                  >
                    ✕
                  </span>
                )}
              </button>
            ))}
            {activeFile && (/\.html?$/i.test(activeFile.name) || /\.md$/i.test(activeFile.name)) && (
              <span className="html-preview-tabs">
                <button className={`file-tab ${!htmlPreview ? 'active' : ''}`} onClick={() => setHtmlPreview(false)}>Код</button>
                <button className={`file-tab ${htmlPreview ? 'active' : ''}`} onClick={() => setHtmlPreview(true)}>Превью</button>
              </span>
            )}
          </div>
          <div className="code-view" style={{ flex: hideTerminal ? 1 : undefined }}>
            {activeFile ? (
              htmlPreview && /\.html?$/i.test(activeFile.name) ? (
                <iframe title="Предпросмотр HTML" className="html-preview-frame" sandbox="allow-scripts" srcDoc={activeFile.content} />
              ) : htmlPreview && /\.md$/i.test(activeFile.name) ? (
                <div className="md-preview"><Markdown text={activeFile.content} light={theme === 'light'} /></div>
              ) : (
                <MonacoCodeEditor
                  value={activeFile.content}
                  language={activeFile.name.endsWith('.md') ? 'markdown' : activeFile.lang === 'text' ? 'plaintext' : monacoLanguage}
                  theme={theme === 'light' ? 'vs' : 'vs-dark'}
                  fontSize={editorFontSize}
                  onChange={(v) => onEditorChange?.(activeFile.name, v)}
                />
              )
            ) : (
              <div style={{ padding: 16, color: 'var(--text-dim)' }}>Файл не выбран</div>
            )}
          </div>

          {!hideTerminal && <div className="resize-handle resize-handle-h" onMouseDown={startTerminalResize} title="Потяни, чтобы изменить высоту терминала" />}
          <div className="pane-header terminal-header">
            <span>ТЕРМИНАЛ</span>
            <div className="pane-header-actions">
              <span className="pane-sub">вывод</span>
              <button className="pane-btn" title={hideTerminal ? 'Показать терминал' : 'Скрыть терминал'} onClick={() => setHideTerminal(v => !v)}>
                {hideTerminal ? '▴' : '▾'}
              </button>
            </div>
          </div>
          {!hideTerminal && (
            <div className="terminal" ref={termRef} onScroll={handleTermScroll} style={{ height: terminalH, minHeight: terminalH }}>
              {terminalLines.map((line, i) => {
                let cls = '';
                if (line.startsWith('[error]')) cls = 'err';
                else if (line.startsWith('[done]') || line.startsWith('[out]')) cls = 'ok';
                else if (line.startsWith('[pipeline]')) cls = 'info';
                else if (line.startsWith('[model]') || line.startsWith('[cancelled]')) cls = 'info';
                else if (line.startsWith('[write]') || line.startsWith('[run]')) cls = 'write';
                return (
                  <div key={`term-${i}`} className={`term-line ${cls}`}>{line}</div>
                );
              })}
            </div>
          )}

          <div className="run-panel">
            <div className="run-panel-head">
              <span>▶ ЗАПУСК ФАЙЛА</span>
              <button className="btn primary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={() => onRunFile?.(runInput)} disabled={!onRunFile}>
                ▶ Запустить
              </button>
            </div>
            <textarea
              value={runInput}
              onChange={(e) => setRunInput(e.target.value)}
              placeholder={projectRoot ? 'Вход программы (stdin), например: 5 + 3 или числа по строкам' : 'Сначала открой папку проекта слева (кнопка «Папка»)'}
              rows={2}
            />
            <details style={{ marginTop: 8 }}>
              <summary style={{ cursor: 'pointer', fontSize: 11, color: 'var(--text-muted)' }}>Как запускается</summary>
              <div className="small-muted" style={{ marginTop: 6, lineHeight: 1.6 }}>
                C++ — g++, Python — python/py, C# — dotnet run по .csproj, JS — node, HTML — браузер, Bash/Rust/Go/Java — соответствующими тулчейнами. Вывод появится в терминале выше.
              </div>
            </details>
            {lastBackup && (
              <div style={{ marginTop: 8 }}>
                <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12 }} onClick={() => onRollback?.()} title={lastBackup.backupRel}>
                  ↩ Откатить файл ({lastBackup.rel})
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
