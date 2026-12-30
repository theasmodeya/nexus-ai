import { type Dispatch, type SetStateAction } from 'react';
import type { AgentProfile, AppSettings, Attachment, ChatSession, Message, Mode, PipelineKind, PipelineRun, ProjectFileEntry, UpdateStateInfo } from '../types';
import { buildModelCandidates, findAvailableModel, providerHasKey, sendChat } from './providers';
import { detectLanguageAndFile, extractCode, parseMultiFileOutput, runPipeline, stageLabelFor } from './pipeline';
import { appInstruction, detectAppIdentity, entryPathFor, filesToProtocol, normalizeAppFiles } from './appIdentity';
import { classifyTaskIntent } from './taskIntent';
import { pluginHookEnabled } from './plugins';
import { filesToAttachments, MAX_ATTACHMENTS_PER_MESSAGE } from './attachments';
import { uid } from './defaults';

export interface PipelineHandlersCtx {
  mode: Mode;
  settings: AppSettings;
  activeSessionId: string | null;
  appVersion: string;
  updateInfo: UpdateStateInfo | null;
  setUpdateInfo: Dispatch<SetStateAction<UpdateStateInfo | null>>;
  setLastUpdateCheckAt: Dispatch<SetStateAction<number | null>>;
  setDevLaunchFailed: Dispatch<SetStateAction<boolean>>;
  setInput: Dispatch<SetStateAction<string>>;
  chatAttachments: Attachment[];
  setChatAttachments: Dispatch<SetStateAction<Attachment[]>>;
  agentAttachments: Attachment[];
  setAgentAttachments: Dispatch<SetStateAction<Attachment[]>>;
  agentInput: string;
  setAgentInput: Dispatch<SetStateAction<string>>;
  pipelineMode: PipelineKind;
  setPipelineMode: Dispatch<SetStateAction<PipelineKind>>;
  setAgentBusy: Dispatch<SetStateAction<boolean>>;
  setPipelineRuns: Dispatch<SetStateAction<PipelineRun[]>>;
  setSelectedFileName: Dispatch<SetStateAction<string>>;
  openFiles: { name: string; content: string; lang: string; diskPath?: string }[];
  setOpenFiles: Dispatch<SetStateAction<{ name: string; content: string; lang: string; diskPath?: string }[]>>;
  projectRoot: string | null;
  projectFiles: ProjectFileEntry[];
  setPendingDiskWrite: Dispatch<SetStateAction<{ files: { relPath: string; content: string }[] } | null>>;
  setTerminalLines: Dispatch<SetStateAction<string[]>>;
  pipelineAbortRef: { current: AbortController | null };
  agentBusyRef: { current: boolean };
  agentChatBusyRef: { current: boolean };
  activeSession: ChatSession | null;
  pushToast: (text: string, kind?: 'ok' | 'err' | 'info') => void;
  notifyDone: (title: string, body: string) => void;
  ensureSessionForMode: (targetMode: Mode) => ChatSession;
  updateSession: (id: string, updater: (s: ChatSession) => ChatSession) => void;
  handleSendChat: (overrideText?: string, overrideHistory?: Message[], overrideAttachments?: Attachment[], targetSession?: ChatSession | null) => Promise<void>;
  stopAgentChat: () => void;
  updateAgent: (key: string, patch: Partial<AgentProfile>) => void;
  langForPath: (p: string) => string;
}

export default function usePipelineHandlers(ctx: PipelineHandlersCtx) {
  const { mode, settings, activeSessionId, appVersion, updateInfo, setUpdateInfo, setLastUpdateCheckAt, setDevLaunchFailed, setInput, chatAttachments, setChatAttachments, agentAttachments, setAgentAttachments, agentInput, setAgentInput, pipelineMode, setPipelineMode, setAgentBusy, setPipelineRuns, setSelectedFileName, openFiles, setOpenFiles, projectRoot, projectFiles, setPendingDiskWrite, setTerminalLines, pipelineAbortRef, agentBusyRef, agentChatBusyRef, activeSession, pushToast, notifyDone, ensureSessionForMode, updateSession, handleSendChat, stopAgentChat, updateAgent, langForPath } = ctx;
  async function handleRunPipeline(taskOverride?: string, kindOverride?: PipelineKind) {
    const task = (taskOverride ?? agentInput).trim();
    const pendingAttachments = mode === 'chat' ? chatAttachments : agentAttachments;
    if ((!task && !pendingAttachments.length) || agentBusyRef.current || agentChatBusyRef.current) return;
    const effectiveTask = task || 'Что это? Опиши изображение.';
    let session = activeSession;
    if (!session) session = ensureSessionForMode(mode);
  
    // Build и Plan работают в одной сессии. Обычный разговор и вопрос с
    // картинкой всегда идут в чат: конвейер нужен только явной задаче на код/план.
    {
      const modeForIntent = kindOverride || pipelineMode;
      const isConversationMessage = modeForIntent === 'chat' || pendingAttachments.length > 0 || classifyTaskIntent(effectiveTask, modeForIntent) === 'chat';
      if (isConversationMessage) {
        const sess = session!;
        const history = sess.messages;
        const sent = mode === 'chat' ? chatAttachments : agentAttachments;
        if (mode === 'chat') {
          setInput('');
          setChatAttachments([]);
        } else {
          setAgentInput('');
          setAgentAttachments([]);
        }
        setTerminalLines((prev) => [...prev, `> Чат: ${effectiveTask}`]);
        await handleSendChat(effectiveTask, history, sent, sess);
        return;
      }
    }
  
    const userMsg: Message = { id: uid('m'), role: 'user', content: task, createdAt: Date.now() };
    updateSession(session.id, (s) => ({
      ...s,
      title: s.messages.length === 0 ? task.slice(0, 40) : s.title,
      messages: [...s.messages, userMsg],
      updatedAt: Date.now(),
    }));
    const sentAgentAttachments = mode === 'chat' ? chatAttachments : agentAttachments;
    if (mode === 'chat') {
      setInput('');
      setChatAttachments([]);
    } else {
      setAgentInput('');
      setAgentAttachments([]);
    }
    agentBusyRef.current = true;
    setAgentBusy(true);
    const pipelineController = new AbortController();
    pipelineAbortRef.current = pipelineController;
    setTerminalLines((prev) => [...prev, `> Запрос: ${task}`]);
  
    // История остаётся общей при переключении Build / Plan, как в OpenCode.
    const conversationContext = session.messages
      .slice(-12)
      .map((message) => `${message.role === 'assistant' ? 'Ассистент' : message.role === 'user' ? 'Пользователь' : 'Система'}:\n${message.content}`)
      .join('\n\n')
      .slice(-16000);
  
    // Контекст проекта: @файл в задаче -> содержимое файла подмешивается в промпт первого этапа.
    let mentionedContext = '';
    {
      const refs = Array.from(new Set(Array.from(task.matchAll(/@([^\s@]+)/g)).map((m) => m[1].replace(/[,.;)!?]+$/, ''))));
      if (refs.length) {
        const chunks: string[] = [];
        for (const ref of refs) {
          const projFile =
            projectFiles.find((f) => !f.isDir && f.path === ref) ||
            projectFiles.find((f) => !f.isDir && f.path.endsWith('/' + ref)) ||
            projectFiles.find((f) => !f.isDir && f.name === ref);
          const rel = projFile?.path || ref;
          let content = openFiles.find((f) => f.diskPath === rel || f.name === rel)?.content;
          if (!content && projectRoot && window.nexus?.fs) {
            try {
              const rr = await window.nexus.fs.readFile(rel);
              if (rr.ok) content = rr.content;
            } catch {}
          }
          if (content) {
            chunks.push(`### @${rel}\n${String(content).slice(0, 8000)}`);
            setTerminalLines((prev) => [...prev, `[context] Вложен файл проекта: ${rel} (${String(content).length} симв.)`]);
          } else {
            setTerminalLines((prev) => [...prev, `[context] Не нашёл файл по упоминанию @${ref}`]);
          }
        }
        if (chunks.length) {
          mentionedContext = `--- Файлы проекта, упомянутые пользователем (@...) ---\n\n${chunks.join('\n\n')}`;
        }
      }
    }
  
    const formatterEnabled = pluginHookEnabled(settings.plugins, 'onBeforeWriteFile', 'formatter');
    const detected = detectLanguageAndFile(task);
    const kind = kindOverride || pipelineMode;
    if (kindOverride) setPipelineMode(kindOverride);
    let deferredAutofix = false;

    // Каждое приложение из Build создаётся в своей папке внутри «Проектов Onix»:
    // название выводим из запроса, все файлы приложения кладём туда.
    const appIdentity = kind === 'plan' ? null : detectAppIdentity(task, detected.language, detected.fileName);
    const appEntryPath = appIdentity ? entryPathFor(appIdentity) : detected.fileName;
    if (appIdentity) {
      setTerminalLines((prev) => [...prev, `[app] Создаю приложение «${appIdentity.title}» в папке «Проекты Onix/${appIdentity.folder}» (файлы: ${appIdentity.files.join(', ')}).`]);
    }

    const placeholderRun: PipelineRun = {
      id: uid('run'),
      sessionId: activeSessionId || activeSession?.id || undefined,
      task,
      language: detected.language,
      fileName: kind === 'plan' ? 'plan.md' : appEntryPath,
      stages: settings.agents.map((a) => ({
        agentKey: a.id || a.role,
        role: a.role,
        label: stageLabelFor(a.role, kind, a.label),
        status: a.enabled ? 'pending' : 'skipped',
        model: a.model,
        provider: a.provider,
        output: '',
      })),
      finalCode: '',
      status: 'running',
      createdAt: Date.now(),
      kind,
    };
    setPipelineRuns((prev) => [placeholderRun, ...prev]);
  
    try {
      const run = await runPipeline({
        task,
        agents: settings.agents,
        providers: settings.providers,
        shouldFormat: formatterEnabled,
        kind,
        appInstruction: appIdentity ? appInstruction(appIdentity) : undefined,
        context: [conversationContext ? `--- История этого диалога ---\n${conversationContext}` : '', mentionedContext]
          .filter(Boolean)
          .join('\n\n') || undefined,
        attachments: sentAgentAttachments.length ? sentAgentAttachments : undefined,
        signal: pipelineController.signal,
        autoCheckAgents: settings.autoCheckAgentsBeforeRun ?? true,
        onAgentModelResolved: (key, info) => {
          updateAgent(key, {
            // неудачную модель не сохраняем как основную — только рабочую
            ...(info.status === 'ok' ? { model: info.model } : {}),
            modelStatus: info.status,
            modelStatusMessage: info.message,
            modelCheckedAt: info.checkedAt,
          });
          if (info.status === 'ok') {
            setTerminalLines((prev) => [...prev, `[model] ${key}: доступна модель ${info.provider}/${info.model}.`]);
          }
        },
        onEvent: (e) => {
          if (e.type === 'stage-start' || e.type === 'stage-progress' || e.type === 'stage-done' || e.type === 'stage-error') {
            setPipelineRuns((prev) =>
              prev.map((r) => {
                if (r.id !== placeholderRun.id) return r;
                const stages = r.stages.map((s) => ((s.agentKey || s.role) === (e.stage.agentKey || e.stage.role) ? { ...e.stage } : s));
                // update file name/lang once we know from task on first event (pipeline computes internally; we infer)
                return { ...r, stages };
              })
            );
            if (e.type === 'stage-start') {
              setTerminalLines((prev) => [...prev, `[pipeline] ${e.stage.label} запущен (${e.stage.provider}/${e.stage.model})...`]);
            }
            if (e.type === 'stage-done') {
              setTerminalLines((prev) => [...prev, `[pipeline] ${e.stage.label} завершил работу.${e.stage.notes ? ' (' + e.stage.notes + ')' : ''}`]);
            }
            if (e.type === 'stage-error') {
              setTerminalLines((prev) => [...prev, `[pipeline] ${e.stage.label} ошибка: ${e.stage.notes || 'неизвестно'}`]);
            }
          }
          if (e.type === 'done') {
            const isPlanRun = e.run.kind === 'plan';
            const lang = isPlanRun ? 'markdown' : e.run.language;
            const parsedFiles = !isPlanRun ? parseMultiFileOutput(e.run.finalCode) : null;
            const rawOutFiles = parsedFiles || [{ path: e.run.fileName, content: e.run.finalCode }];
            const outFiles = !isPlanRun && appIdentity ? normalizeAppFiles(rawOutFiles, appIdentity) : rawOutFiles;
            const outEntryPath = !isPlanRun && appIdentity ? appEntryPath : e.run.fileName;
            const runForUi: PipelineRun = !isPlanRun && appIdentity
              ? { ...e.run, fileName: outEntryPath, finalCode: filesToProtocol(outFiles) }
              : e.run;
            // Сохраняем id placeholder-а, чтобы PipelineCard/StageCard не перемонтировались
            // и раскрытые карточки этапов не схлопывались в конце работы.
            setPipelineRuns((prev) => prev.map((r) => (r.id === placeholderRun.id ? { ...runForUi, id: placeholderRun.id, sessionId: placeholderRun.sessionId } : r)));
            if (e.run.status === 'cancelled') {
              setTerminalLines((prev) => [...prev, '[cancelled] Конвейер остановлен пользователем. Финальный файл не записан.']);
              const cancelMsg: Message = { id: uid('m'), role: 'assistant', content: '🛑 Конвейер остановлен. Финальный файл не записан.', createdAt: Date.now(), meta: { pipelineRunId: e.run.id } };
              updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, cancelMsg], updatedAt: Date.now() }));
              return;
            }
            setOpenFiles((prev) => {
              let next = [...prev];
              for (const of1 of outFiles) {
                const entry = { name: of1.path, content: of1.content, lang: isPlanRun ? 'markdown' : langForPath(of1.path) };
                const idx = next.findIndex((f) => f.name === entry.name);
                if (idx >= 0) next[idx] = { ...next[idx], content: entry.content, lang: entry.lang };
                else next = [...next, entry];
              }
              return next;
            });
            setSelectedFileName(outEntryPath);
            // Автопочинка по компиляции: если открыта папка проекта — сначала проверяем
            // компиляцию, и только потом (после возможного цикла исправлений) показываем
            // подтверждение записи. Сама запись на диск — только после «Да».
            const willAutofix = !isPlanRun && !!projectRoot && !!window.nexus?.fs;
            if (willAutofix) {
              deferredAutofix = true;
              setTerminalLines((prev) => [...prev, `[autofix] Проверяю компиляцию перед записью на диск (${outFiles.length} файл(ов))...`]);
              return;
            }
            if (window.nexus?.fs) {
              setPendingDiskWrite({ files: outFiles.map((f) => ({ relPath: f.path, content: f.content })) });
              setTerminalLines((prev) => [...prev, `[write] Финальные файлы готовы: ${outFiles.map((f) => f.path).join(', ')}. Ожидаю подтверждение записи на диск...`]);
            }
            if (isPlanRun) {
              setTerminalLines((prev) => [
                ...prev,
                `[write] План записан в ${e.run.fileName}. Код не изменялся (режим Plan).`,
                `[hint] Для реализации переключись в Build и запусти ту же задачу.`,
                `[done] Планирование завершено.`,
              ]);
            } else {
              const runCmd =
                lang === 'python' ? `python ${outEntryPath}` :
                lang === 'csharp' ? 'dotnet run' :
                lang === 'html' ? `открой ${outEntryPath} в браузере` :
                lang === 'javascript' || lang === 'typescript' ? `открой ${outEntryPath} в браузере` :
                lang === 'bash' ? `bash ${outEntryPath}` :
                lang === 'rust' ? `rustc ${outEntryPath} -o app && ./app` :
                lang === 'go' ? `go run ${outEntryPath}` :
                lang === 'java' ? `javac ${outEntryPath} && java ${outEntryPath.replace(/\.java$/i, '')}` :
                `g++ ${outEntryPath} -o app && ./app`;
              setTerminalLines((prev) => [
                ...prev,
                `[write] Финальный код записан в ${outEntryPath} (только после этапа 3).`,
                `[hint] Команда запуска: ${runCmd}`,
                `[done] Конвейер завершён.`,
              ]);
            }
  
            // add assistant summary message
            const summary = buildPipelineSummary(runForUi);
            const asst: Message = { id: uid('m'), role: 'assistant', content: summary, createdAt: Date.now(), meta: { pipelineRunId: e.run.id } };
            updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, asst], updatedAt: Date.now() }));
            notifyDone('Onix: генерация завершена', outEntryPath);
          }
        },
      });
  
      // ensure placeholder replaced (in case done event missed)
      setPipelineRuns((prev) => prev.map((r) => (r.id === placeholderRun.id ? { ...run, id: placeholderRun.id, sessionId: placeholderRun.sessionId } : r)));
  
      // Автопочинка по ошибке компиляции: до 3 попыток Исправлятора с текстом ошибки компилятора.
      if (deferredAutofix && run.status === 'done' && window.nexus?.fs) {
        const fixer = settings.agents.find((a) => a.role === 'fixer');
        const rawNow = parseMultiFileOutput(run.finalCode) || [{ path: run.fileName, content: run.finalCode }];
        let filesNow = appIdentity ? normalizeAppFiles(rawNow, appIdentity) : rawNow;
        let finalRun: PipelineRun = appIdentity ? { ...run, fileName: appEntryPath, finalCode: filesToProtocol(filesNow) } : run;
        let autofixUsed = 0;
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (pipelineController.signal.aborted) break;
          const primary =
            filesNow.find((f) => f.path === appEntryPath) ||
            filesNow.find((f) => f.path === run.fileName) ||
            filesNow.find((f) => /\.(cpp|c|hpp|py|cs|js|mjs|ts|rs|go|java|sh)$/i.test(f.path)) ||
            filesNow[0];
          if (!primary) break;
          let comp: { ok: boolean; skipped?: boolean; output: string; error?: string };
          try {
            // Компилируем ВСЕ файлы проекта (соседние заголовки/модули на месте),
            // а не только главный файл в изоляции.
            comp = window.nexus.fs.compileFiles
              ? await window.nexus.fs.compileFiles(filesNow, primary.path)
              : await window.nexus.fs.compileSource(primary.path, primary.content);
          } catch (e: any) {
            comp = { ok: false, output: String(e?.message || e) };
          }
          if (comp.skipped) {
            setTerminalLines((prev) => [...prev, `[autofix] Проверка компиляции пропущена для этого типа файлов.`]);
            break;
          }
          let failureText: string | null = null;
          if (comp.ok) {
            // Компиляция прошла — прогоняем тесты проекта, если они обнаружены.
            try {
              const tr = await window.nexus.fs.runTests();
              if (tr.ran) {
                setTerminalLines((prev) => [...prev, `[autofix] Тесты (${tr.command || 'tests'}): ${tr.ok ? 'пройдены ✅' : 'упали ❌'}`]);
                if (!tr.ok) failureText = tr.output || tr.error || 'тесты упали';
              }
            } catch {}
            if (!failureText) {
              setTerminalLines((prev) => [...prev, `[autofix] Компиляция успешна${autofixUsed ? ` после ${autofixUsed} исправлени(й)` : ''}.`]);
              break;
            }
          }
          const errText = (failureText || comp.output || comp.error || 'ошибка компиляции').slice(0, 4000);
          setTerminalLines((prev) => [...prev, `[autofix] Попытка ${attempt}: ошибка компиляции:\n${errText.split('\n').slice(0, 40).join('\n')}`]);
          if (!fixer) break;
          const provider = settings.providers.find((p) => p.id === fixer.provider) || settings.providers[0];
          if (!providerHasKey(provider)) {
            setTerminalLines((prev) => [...prev, `[autofix] Нет API-ключа для Исправлятора (${provider.name}) — дальше не исправляю.`]);
            break;
          }
          let model = fixer.model;
          if (settings.autoCheckAgentsBeforeRun ?? true) {
            try {
              const found = await findAvailableModel(provider, buildModelCandidates(provider, fixer.model, []), { maxAttempts: 5, signal: pipelineController.signal });
              if (found.model) model = found.model;
            } catch {}
          }
          if (pipelineController.signal.aborted) break;
          try {
            const rawFix = await sendChat({
              provider,
              model,
              systemPrompt: fixer.systemPrompt,
              temperature: fixer.temperature,
              messages: [{
                id: uid('m'),
                role: 'user',
                content: `Задача: ${task}\n${appIdentity ? `\n${appInstruction(appIdentity)}\n` : ''}\nКомпилятор/интерпретатор вернул ошибку:\n${errText}\n\nИсправь код. Верни ПОЛНУЮ исправленную версию: если файлов несколько — в формате === FILE: путь === для каждого файла, если один — обычным блоком кода.\n\nТЕКУЩАЯ ВЕРСИЯ КОДА (после предыдущих исправлений):\n${filesNow.length > 1 ? filesNow.map((f) => `=== FILE: ${f.path} ===\n${f.content}`).join('\n') : filesNow[0]?.content || ''}`,
                createdAt: Date.now(),
              }],
              signal: pipelineController.signal,
            });
            const parsedFix = parseMultiFileOutput(rawFix);
            const rawFixFiles = parsedFix || [{ path: primary.path, content: extractCode(rawFix) + '\n' }];
            filesNow = appIdentity ? normalizeAppFiles(rawFixFiles, appIdentity) : rawFixFiles;
            finalRun = { ...finalRun, fileName: appIdentity ? appEntryPath : finalRun.fileName, finalCode: appIdentity ? filesToProtocol(filesNow) : (parsedFix ? rawFix.trim() : filesNow[0].content) };
            autofixUsed = attempt;
            setPipelineRuns((prev) => prev.map((r) => (r.id === placeholderRun.id ? { ...finalRun, id: placeholderRun.id, sessionId: placeholderRun.sessionId } : r)));
            setOpenFiles((prev) => {
              const next = [...prev];
              for (const nf of filesNow) {
                const idx = next.findIndex((f) => f.name === nf.path);
                if (idx >= 0) next[idx] = { ...next[idx], content: nf.content };
                else next.push({ name: nf.path, content: nf.content, lang: langForPath(nf.path) });
              }
              return next;
            });
            setTerminalLines((prev) => [...prev, `[autofix] Исправлятор (${provider.name}/${model}) прислал исправление, проверяю снова...`]);
          } catch (e: any) {
            setTerminalLines((prev) => [...prev, `[autofix] Исправление не удалось: ${String(e?.message || e)}`]);
            break;
          }
        }
        if (!pipelineController.signal.aborted) {
          setPendingDiskWrite({ files: filesNow.map((f) => ({ relPath: f.path, content: f.content })) });
          setTerminalLines((prev) => [...prev, `[write] Финальные файлы готовы (${filesNow.map((f) => f.path).join(', ')}). Ожидаю подтверждение записи на диск...`]);
          const summary = buildPipelineSummary(finalRun);
          const asst: Message = { id: uid('m'), role: 'assistant', content: summary, createdAt: Date.now(), meta: { pipelineRunId: finalRun.id } };
          updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, asst], updatedAt: Date.now() }));
          notifyDone('Onix: генерация завершена', `${finalRun.fileName}${autofixUsed ? ` (автопочинка: ${autofixUsed} попыт.)` : ''}`);
        }
      }
    } catch (err: any) {
      setTerminalLines((prev) => [...prev, `[error] ${err?.message || err}`]);
      const errMsg: Message = { id: uid('m'), role: 'assistant', content: `Ошибка конвейера: ${err?.message || err}`, createdAt: Date.now() };
      updateSession(session!.id, (s) => ({ ...s, messages: [...s.messages, errMsg], updatedAt: Date.now() }));
    } finally {
      if (pipelineAbortRef.current === pipelineController) pipelineAbortRef.current = null;
      agentBusyRef.current = false;
      setAgentBusy(false);
    }
  }
  
  async function handleImplementPlan(run: PipelineRun) {
    setPipelineMode('build');
    const text = `${run.task}\n\n# Утверждённый план (режим Plan)\n${run.finalCode}`;
    setAgentInput('');
    setTerminalLines((prev) => [...prev, '[plan] Запускаю реализацию утверждённого плана в режиме Build...']);
    await handleRunPipeline(text, 'build');
  }
  
  function stopPipeline() {
    stopAgentChat();
    try { pipelineAbortRef.current?.abort(); } catch {}
    setTerminalLines((prev) => [...prev, '[cancelled] Нажата кнопка «Остановить» — прерываем запросы конвейера...']);
  }
  
  async function handleFilesDropped(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    const images = list.filter((f) => f.type.startsWith('image/'));
    let texts = '';
    for (const f of list) {
      if (f.type.startsWith('image/') || f.size > 512 * 1024) continue;
      try { texts += `\n\n--- файл: ${f.name} ---\n${(await f.text()).slice(0, 8000)}`; } catch {}
    }
    if (mode === 'chat') {
      if (images.length) {
        const atts = await filesToAttachments(images);
        if (atts.length) setChatAttachments((prev) => [...prev, ...atts].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
      }
      if (texts) setInput((prev) => prev + texts);
    } else {
      if (images.length) {
        const atts = await filesToAttachments(images);
        if (atts.length) setAgentAttachments((prev) => [...prev, ...atts].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
      }
      if (texts) setAgentInput((prev) => prev + texts);
    }
  }
  
  async function handleCheckUpdates() {
    setDevLaunchFailed(false);
    try {
      if (!window.nexus?.update?.check) {
        pushToast('Проверка обновлений доступна только в desktop-версии Onix.', 'err');
        return;
      }
      const betaEnabled = settings.plugins.some((p) => p.id === 'beta-updates' && p.enabled);
      // Сразу показываем «проверяем», даже если IPC отвечает мгновенно (dev).
      setUpdateInfo((prev) => ({
        status: 'checking',
        channel: prev?.channel || 'dev',
        currentVersion: prev?.currentVersion || appVersion,
        latestVersion: prev?.latestVersion ?? null,
        progress: 0,
        message: 'Проверяем обновления...',
      }));
      const s = await window.nexus?.update?.check({ allowPrerelease: betaEnabled });
      setLastUpdateCheckAt(Date.now());
      if (s) {
        setUpdateInfo(s);
        if (s.status === 'not-available') {
          pushToast(`Обновлений нет — установлена последняя версия v${s.currentVersion || appVersion}.`, 'info');
        } else if (s.status === 'error') {
          pushToast(`Ошибка проверки обновлений: ${s.message || 'неизвестная ошибка'}`, 'err');
        } else if (s.status === 'available') {
          pushToast(`Доступно обновление v${s.latestVersion || ''}`, 'ok');
        }
      } else {
        pushToast('Проверка обновлений не вернула результат. Если приложение давно запущено — перезапусти его и попробуй ещё раз.', 'err');
      }
    } catch (e: any) {
      pushToast(`Ошибка проверки обновлений: ${String(e?.message || e)}`, 'err');
    }
  }
  
  async function handleUpdatePillClick() {
    if (!updateInfo) {
      await handleCheckUpdates();
      return;
    }
    try {
      if (updateInfo.channel === 'dev') {
        setDevLaunchFailed(false);
        const ok = await window.nexus?.update?.runDevScript();
        if (!ok) setDevLaunchFailed(true);
        return;
      }
      if (updateInfo.status === 'available') {
        const s = await window.nexus?.update?.download();
        if (s) setUpdateInfo(s);
      } else if (updateInfo.status === 'downloaded') {
        await window.nexus?.update?.install();
      } else if (updateInfo.status !== 'checking' && updateInfo.status !== 'downloading') {
        await handleCheckUpdates();
      }
    } catch (e: any) {
      pushToast(`Ошибка обновления: ${String(e?.message || e)}`, 'err');
    }
  }
  
  function buildPipelineSummary(run: PipelineRun): string {
    const isPlanRun = run.kind === 'plan';
    const lines: string[] = [];
    lines.push(isPlanRun ? `### 📐 План готов: ${run.fileName}` : run.status === 'error' ? `### ⚠️ Конвейер завершён с ошибкой: ${run.fileName}` : `### Конвейер завершён: ${run.fileName}`);
    lines.push(`Задача: ${run.task}`);
    lines.push('');
    for (const s of run.stages) {
      const icon = s.status === 'done' ? '✅' : s.status === 'error' ? '⚠️' : s.status === 'skipped' ? '⏭️' : '⏳';
      lines.push(`${icon} **${s.label}** — ${s.status}${s.notes ? ` (${s.notes})` : ''}  `);
      lines.push(`Модель: \`${s.provider}/${s.model}\``);
      lines.push('');
    }
    if (isPlanRun) {
      lines.push(`План записан в файл **${run.fileName}** (см. вкладку справа). Код не изменялся — для реализации переключись в Build.`);
      lines.push('');
      lines.push(run.finalCode.trim());
    } else {
      lines.push(`Финальный код записан в файл **${run.fileName}** (см. вкладку справа).`);
      lines.push('');
      lines.push('```' + (run.language === 'python' ? 'python' : run.language === 'csharp' ? 'csharp' : 'cpp'));
      lines.push(run.finalCode.trim());
      lines.push('```');
    }
    return lines.join('\n');
  }
  
  
  return { handleRunPipeline, handleImplementPlan, stopPipeline, handleFilesDropped, handleCheckUpdates, handleUpdatePillClick, buildPipelineSummary };
}
