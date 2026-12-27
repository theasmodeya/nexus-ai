import { AppSettings, ChatSession, LanguageInfo, ProviderConfig, AgentProfile, PluginDef } from '../types';

export const LANGUAGES: Record<string, LanguageInfo> = {
  cpp: { id: 'cpp', name: 'C++', ext: '.cpp', runCommand: 'g++ main.cpp -o app && ./app', monacoLang: 'cpp' },
  csharp: { id: 'csharp', name: 'C#', ext: '.cs', runCommand: 'dotnet run', monacoLang: 'csharp' },
  python: { id: 'python', name: 'Python', ext: '.py', runCommand: 'python main.py', monacoLang: 'python' },
  html: { id: 'html', name: 'HTML', ext: '.html', runCommand: 'открой index.html в браузере', monacoLang: 'html' },
  javascript: { id: 'javascript', name: 'JavaScript', ext: '.js', runCommand: 'node main.js', monacoLang: 'javascript' },
  typescript: { id: 'typescript', name: 'TypeScript', ext: '.ts', runCommand: 'npx tsx main.ts', monacoLang: 'typescript' },
  bash: { id: 'bash', name: 'Bash', ext: '.sh', runCommand: 'bash main.sh', monacoLang: 'shell' },
  rust: { id: 'rust', name: 'Rust', ext: '.rs', runCommand: 'rustc main.rs -o app && ./app', monacoLang: 'rust' },
  go: { id: 'go', name: 'Go', ext: '.go', runCommand: 'go run main.go', monacoLang: 'go' },
  java: { id: 'java', name: 'Java', ext: '.java', runCommand: 'javac Main.java && java Main', monacoLang: 'java' },
};

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    apiKey: '',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    enabled: true,
    // Порядок важен: сначала кандидаты для автоподбора (probe перебирает сверху вниз).
    // Реально доступные именно вашему ключу модели подтянутся кнопкой «Загрузить модели».
    models: [
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.5-pro',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-1.5-flash',
      'gemini-1.5-flash-8b',
      'gemini-1.5-pro',
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    enabled: true,
    models: [
      'gpt-4o-mini',
      'gpt-4o',
      'gpt-4.1-mini',
      'gpt-4.1',
      'gpt-4.1-nano',
      'o4-mini',
      'gpt-5-mini',
      'gpt-5',
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    apiKey: '',
    baseUrl: 'https://openrouter.ai/api/v1',
    enabled: true,
    models: [
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-sonnet',
      'anthropic/claude-sonnet-4',
      'google/gemini-2.5-flash',
      'google/gemini-2.0-flash-001',
      'google/gemini-2.0-flash-exp:free',
      'deepseek/deepseek-chat',
      'deepseek/deepseek-r1',
      'deepseek/deepseek-r1:free',
      'qwen/qwen-2.5-coder-32b-instruct',
      'qwen/qwen3-coder',
      'meta-llama/llama-3.3-70b-instruct',
      'meta-llama/llama-3.1-8b-instruct:free',
      'cohere/command-r-plus',
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    apiKey: '',
    baseUrl: 'https://api.anthropic.com/v1',
    enabled: true,
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-3-5-sonnet-latest'],
  },
  {
    id: 'groq',
    name: 'Groq',
    apiKey: '',
    baseUrl: 'https://api.groq.com/openai/v1',
    enabled: true,
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'deepseek-r1-distill-llama-70b'],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek (официальный)',
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    enabled: true,
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    apiKey: '',
    baseUrl: 'https://api.mistral.ai/v1',
    enabled: true,
    models: ['mistral-large-latest', 'mistral-small-latest', 'codestral-latest'],
  },
  {
    id: 'custom',
    name: 'Custom (любой OpenAI-совместимый: LM Studio, vLLM…)',
    apiKey: '',
    baseUrl: 'http://localhost:1234/v1',
    enabled: true,
    models: ['local-model'],
  },
  {
    id: 'ollama',
    name: 'Ollama (локально)',
    apiKey: '',
    baseUrl: 'http://localhost:11434',
    enabled: true,
    models: [
      'nexus-coder:latest',
      'nexus-chat:latest',
      'qwen2.5-coder:7b',
      'qwen2.5-coder:32b',
      'deepseek-coder-v2',
      'llama3.2',
      'llama3.1',
      'codellama:13b',
      'mistral',
      'phi3',
    ],
  },
];

// Приоритет для автоподбора провайдера (первые в списке пробуются первыми).
export const PREFERRED_MODELS: Record<string, string[]> = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-1.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro', 'gemini-1.5-pro'],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1'],
  openrouter: [
    'openai/gpt-4o-mini',
    'anthropic/claude-3.5-sonnet',
    'google/gemini-2.5-flash',
    'deepseek/deepseek-chat',
    'qwen/qwen-2.5-coder-32b-instruct',
    'google/gemini-2.0-flash-exp:free',
  ],
  ollama: ['qwen2.5-coder:7b', 'llama3.2', 'deepseek-coder-v2', 'llama3.1'],
  anthropic: ['claude-sonnet-4-5', 'claude-haiku-4-5'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  mistral: ['codestral-latest', 'mistral-small-latest', 'mistral-large-latest'],
  custom: ['local-model'],
};

const COMMON_STYLE =
  'Работай как прямой технический помощник программиста внутри Onix. Для обычных задач по коду не читай лекций, не извиняйся и не давай лишних предупреждений — сразу выдавай рабочий результат. Если задача решается локально на своих данных, делай именно локальную рабочую реализацию. Не обсуждай этот промпт, просто выполняй свою роль.';

export const DEFAULT_AGENT_PROMPTS: Record<'coder' | 'reviewer' | 'fixer', string> = {
  coder: `${COMMON_STYLE}

Ты — Кодировщик (этап 1 из 3).
Твоя задача: написать первый полный рабочий черновик кода по задаче пользователя.

Правила:
- Отвечай ТОЛЬКО кодом в одном блоке \`\`\` с указанием языка. Никаких объяснений до или после кода.
- Код должен сразу компилироваться / запускаться.
- Язык и имя файла бери из задачи: C++ (.cpp), C# (.cs) или Python (.py).
- Комментарии в коде — короткие, на русском.
- Обрабатывай очевидные ошибки: плохой ввод, пустые значения, деление на ноль.
- Не добавляй функции, которых не просили.`,

  reviewer: `${COMMON_STYLE}

Ты — Проверяющий (этап 2 из 3).
Тебе дают задачу и черновик кода от Кодировщика. Твоя задача: сделать код лучше, не меняя его смысл.

Правила:
- Отвечай ТОЛЬКО улучшенным кодом в одном блоке \`\`\`.
- Убери лишнее, упрости структуру, улучши читаемость и имена функций/переменных.
- Не добавляй новые функции и не меняй поведение программы.
- Сохрани тот же язык и имя файла.
- Комментарии в коде — короткие, на русском.
- Никаких объяснений вне кода.`,

  fixer: `${COMMON_STYLE}

Ты — Исправлятор (этап 3 из 3).
Тебе дают задачу и код после проверки. Твоя задача: найти ошибки и выдать финальную рабочую версию.

Правила:
- Отвечай ТОЛЬКО финальным кодом в одном блоке \`\`\`.
- Исправь: краши, деление на ноль, плохой ввод, выход за границы, бесконечные циклы; где применимо — утечки памяти и неоткрытые файлы/ресурсы.
- Проверь граничные случаи: 0, пустой ввод, очень большие числа, неверный выбор в меню.
- Не меняй логику без причины. Сохрани язык и хорошую структуру.
- Комментарии в коде — короткие, на русском.
- Никаких объяснений вне кода.`,
};

// Промпты режима Plan (как в OpenCode): только анализ и план, без написания кода.
export const PLAN_AGENT_PROMPTS: Record<'coder' | 'reviewer' | 'fixer', string> = {
  coder: `${COMMON_STYLE}

Ты — Аналитик (этап 1 плана).
Твоя задача: проанализировать задачу пользователя, ничего не реализуя.

Правила:
- Отвечай только анализом в Markdown: цель, вход/выход, требования, ограничения, риски.
- Перечисли нужные файлы, функции/классы и зависимости на нужном языке (C++ / C# / Python, если указан).
- Полную реализацию кода НЕ пиши (допустимы только короткие сигнатуры функций).
- Никаких пояснений вне анализа.`,
  reviewer: `${COMMON_STYLE}

Ты — Архитектор плана (этап 2 плана).
Тебе дают задачу и анализ Аналитика. Твоя задача: составить подробный пошаговый план реализации.

Правила:
- Отвечай только планом в Markdown.
- Шаги по порядку: что создать/изменить, в каких файлах, какие функции, как проверять каждый шаг.
- Оформляй шаги чеклистом вида "- [ ] ...".
- Полную реализацию кода НЕ пиши.
- Никаких пояснений вне плана.`,
  fixer: `${COMMON_STYLE}

Ты — Проверяющий план (этап 3 плана).
Тебе дают задачу, анализ и план. Твоя задача: проверить план и вернуть финальную исправленную версию.

Правила:
- Отвечай только финальным планом в Markdown.
- Исправь пропуски, логические ошибки и неучтённые граничные случаи (плохой ввод, деление на ноль и т.п.).
- В конце добавь раздел "Открытые вопросы" — только если реально не хватает информации.
- Полную реализацию кода НЕ пиши.
- Никаких пояснений вне финального плана.`,
};

export const PLAN_STAGE_LABELS: Record<'coder' | 'reviewer' | 'fixer', string> = {
  coder: '🔍 Аналитик',
  reviewer: '📐 Архитектор плана',
  fixer: '🧐 Проверяющий план',
};

// Старые дефолтные промпты (для миграции сохранённых настроек пользователя).
export const LEGACY_AGENT_PROMPTS: Record<string, string[]> = {
  coder: [
    'Ты опытный программист. Напиши ПОЛНЫЙ, рабочий код по задаче пользователя. Отвечай ТОЛЬКО кодом в одном блоке ``` без лишних объяснений до или после. Код должен компилироваться/запускаться сразу. Комментарии в коде на русском.',
  ],
  reviewer: [
    'Ты строгий код-ревьюер. Тебе дадут задачу и код. Улучши код: упрости, убери лишнее, сделай читаемее и эффективнее, сохрани функциональность. НЕ добавляй новых фич. Отвечай ТОЛЬКО финальным кодом в одном блоке ``` без объяснений. Комментарии в коде на русском.',
  ],
  fixer: [
    'Ты инженер по качеству. Тебе дадут задачу и код после ревью. Найди и исправь ошибки: краши, деление на ноль, плохой ввод, переполнения, утечки, граничные случаи. Не меняй логику без причины. Отвечай ТОЛЬКО финальным исправленным кодом в одном блоке ``` без объяснений. Комментарии в коде на русском.',
  ],
};

export const DEFAULT_AGENTS: AgentProfile[] = [
  {
    role: 'coder',
    label: '1️⃣ Кодировщик',
    description: 'Пишет первый рабочий черновик кода по задаче.',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    temperature: 0.7,
    enabled: true,
    systemPrompt: DEFAULT_AGENT_PROMPTS.coder,
    modelStatus: 'unknown',
  },
  {
    role: 'reviewer',
    label: '2️⃣ Проверяющий',
    description: 'Проверяет код, упрощает и переписывает лучше.',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    temperature: 0.3,
    enabled: true,
    systemPrompt: DEFAULT_AGENT_PROMPTS.reviewer,
    modelStatus: 'unknown',
  },
  {
    role: 'fixer',
    label: '3️⃣ Исправлятор',
    description: 'Ищет ошибки и чинит их. Финальная версия.',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    temperature: 0.2,
    enabled: true,
    systemPrompt: DEFAULT_AGENT_PROMPTS.fixer,
    modelStatus: 'unknown',
  },
];

export const DEFAULT_PLUGINS: PluginDef[] = [
  {
    id: 'templates',
    name: 'Шаблоны проектов',
    description: 'Готовые примеры задач для C++ / C# / Python на пустом экране агента и чата.',
    enabled: true,
    builtin: true,
    source: 'builtin',
    version: '1.0.0',
    author: 'Onix',
    permissions: ['commands'],
    contributes: {
      commands: [
        { id: 'calc-cpp', title: '🧮 Калькулятор на C++', prompt: 'Сделай калькулятор на C++', target: 'agent' },
        { id: 'calc-py', title: '🐍 Калькулятор на Python', prompt: 'Сделай калькулятор на Python', target: 'agent' },
        { id: 'sort-cs', title: '#️⃣ Сортировка на C#', prompt: 'Напиши программу сортировки массива на C#', target: 'agent' },
        { id: 'explain-code', title: 'Объясни код простыми словами', prompt: 'Объясни код простыми словами', target: 'chat' },
      ],
      hooks: ['onTaskTemplates'],
    },
  },
  {
    id: 'agent-pack-20',
    name: '🤖 Магазин агентов (20+ модулей)',
    description: 'Пакет 20+ специализированных AI-агентов (Разработка, Контент, Анализ, Коммуникация, Управление) с поддержкой комбинаций и композитных пайплайнов.',
    enabled: true,
    builtin: true,
    source: 'builtin',
    version: '1.0.0',
    author: 'Onix',
    permissions: ['agents', 'commands'],
    contributes: {
      commands: [
        { id: 'agent-code-writer', title: '💻 CodeWriter (Разработка)', prompt: 'Выступи в роли агента CodeWriter: напиши чистый и структурированный код по задаче с комментариями.', target: 'agent' },
        { id: 'agent-code-reviewer', title: '🔍 CodeReviewer (Ревью кода)', prompt: 'Выступи в роли агента CodeReviewer: проанализируй код, найди уязвимости, проблемы производительности и предложи улучшения.', target: 'agent' },
        { id: 'agent-bug-fixer', title: '🐛 BugFixer (Исправление багов)', prompt: 'Выступи в роли агента BugFixer: найди причину ошибки в коде и предоставь готовое исправленное решение.', target: 'agent' },
        { id: 'agent-refactorer', title: '♻️ Refactorer (Рефакторинг)', prompt: 'Выступи в роли агента Refactorer: перепиши код так, чтобы повысить читаемость, уменьшить сложность и убрать дублирование.', target: 'agent' },
        { id: 'agent-test-generator', title: '🧪 TestGenerator (Генератор тестов)', prompt: 'Выступи в роли агента TestGenerator: напиши полный набор юнит-тестов для функций или классов проекта.', target: 'agent' },
        { id: 'agent-copywriter', title: '✍️ CopyWriter (Создание текста)', prompt: 'Выступи в роли агента CopyWriter: напиши убедительный, качественный текст или статью на заданную тему.', target: 'chat' },
        { id: 'agent-editor', title: '📝 Editor (Редактура)', prompt: 'Выступи в роли агента Editor: отредактируй текст, исправь стилистику, грамматику и сделай изложение чётким.', target: 'chat' },
        { id: 'agent-translator', title: '🌐 Translator (Переводчик)', prompt: 'Выступи в роли агента Translator: переведи текст на указанный язык с сохранением профессиональной терминологии и стиля.', target: 'chat' },
        { id: 'agent-summarizer', title: '📊 Summarizer (Саммари)', prompt: 'Выступи в роли агента Summarizer: выдели главные выводы, ключевые мысли и факты из предоставленного текста или кода.', target: 'any' },
        { id: 'agent-seo-optimizer', title: '🚀 SEOOptimizer (SEO)', prompt: 'Выступи в роли агента SEOOptimizer: оптимизируй текст статьи, добавь ключевые слова, мета-описания и заголовки.', target: 'chat' },
        { id: 'agent-data-analyst', title: '📈 DataAnalyst (Аналитик данных)', prompt: 'Выступи в роли агента DataAnalyst: проанализируй данные, найди закономерности, тренды и аномалии.', target: 'any' },
        { id: 'agent-researcher', title: '🔬 Researcher (Исследователь)', prompt: 'Выступи в роли агента Researcher: проведи глубокое исследование вопроса, собери факты, источники и аргументы.', target: 'any' },
        { id: 'agent-fact-checker', title: '🛡️ FactChecker (Проверка фактов)', prompt: 'Выступи в роли агента FactChecker: проверь утверждения на достоверность, логические ошибки и неточности.', target: 'any' },
        { id: 'agent-task-planner', title: '📋 TaskPlanner (Планировщик задач)', prompt: 'Выступи в роли агента TaskPlanner: разбей крупную цель на пошаговый план с приоритетами и критериями успеха.', target: 'any' },
        { id: 'agent-project-coordinator', title: '🏛️ ProjectCoordinator (Координатор)', prompt: 'Выступи в роли агента ProjectCoordinator: оцени риски проекта, зависимости задач и распредели шаги выполнения.', target: 'any' },
        { id: 'agent-auto-pick-skill', title: '✨ Подобрать агентов под задачу', prompt: 'Ты — навык автоподбора агентов Onix. По моей задаче выбери из каталога (CodeWriter, CodeReviewer, BugFixer, Refactorer, TestGenerator, CopyWriter, Editor, Translator, Summarizer, SEOOptimizer, DataAnalyst, Researcher, FactChecker, TrendAnalyzer, EmailAssistant, ChatModerator, SupportAgent, SalesBot, ImageDescriber, VideoSummarizer, AudioTranscriber, TaskPlanner, ProjectCoordinator, TimeTracker) до 5 нужных агентов, объясни одним предложением зачем каждый, и покажи цепочку в порядке выполнения (стрелками). Моя задача: ', target: 'any' },
      ],
    },
  },
  {
    id: 'formatter',
    name: 'Формат кода после записи',
    description: 'Аккуратно нормализует отступы и пустые строки в финальном коде перед записью в файл.',
    enabled: true,
    builtin: true,
    source: 'builtin',
    version: '1.0.0',
    author: 'Onix',
    permissions: ['format'],
    contributes: { hooks: ['onBeforeWriteFile'] },
  },
  {
    // id 'beta-updates' сохранён для совместимости с сохранёнными настройками пользователей;
    // сам плагин теперь — часть основной версии: включён по умолчанию, все 9 фич — реальные команды.
    id: 'beta-updates',
    name: 'Расширенные функции (9 пунктов)',
    description: 'Продвинутые функции основной версии: 1) Пиксель-офис агентов, 2) Живой глаз-статус, 3) Переговоры handoff, 4) Самообучающийся конвейер, 5) Авто-плагины, 6) Time-travel scrubber, 7) Совет двух архитекторов, 8) Страж проекта, 9) Телефонный виджет-глаз. Плюс аудит безопасности. Выключение плагина также отключает бета-канал обновлений.',
    enabled: true,
    builtin: true,
    source: 'builtin',
    version: '2.0.0',
    author: 'Onix',
    permissions: ['betaChannel', 'commands', 'hooks'],
    contributes: {
      commands: [
        {
          id: 'beta-audit-report',
          title: '🛡 Аудит безопасности',
          prompt: 'Покажи отчёт аудита безопасности Onix и статус 9 расширенных функций (Пиксель-офис, Живой глаз, Переговоры агентов, Самообучающийся конвейер, Авто-плагины, Time-travel, Совет двух архитекторов, Страж проекта, Телефонный виджет).',
          target: 'any',
        },
        {
          id: 'beta-pixel-office',
          title: '🏢 Пиксель-офис агентов',
          prompt: 'Активируй режим пиксель-офиса агентов: покажи в текстовой ASCII/пиксельной мини-схеме, как Кодировщик печатает за столом, Проверяющий ходит с лупой, а Исправлятор чинит код.',
          target: 'agent',
        },
        {
          id: 'beta-live-eye-status',
          title: '👁 Живой глаз-статус',
          prompt: 'Опиши статус приложения через живой глаз: глаз следит за курсором, моргает и меняет выражения (чтение/письмо/ожидание). Покажи текстовую схему фаз глаза и что означает каждая фаза для пользователя.',
          target: 'any',
        },
        {
          id: 'beta-handoff-negotiation',
          title: '🤝 Переговоры handoff',
          prompt: 'Запусти переговоры handoff между агентами: Кодировщик передаёт Проверяющему контекст задачи (что сделано, что проверить, риски), Проверяющий возвращает замечания, Исправлятор подтверждает исправления. Покажи протокол передачи по шагам.',
          target: 'agent',
        },
        {
          id: 'beta-learning-pipeline',
          title: '🧠 Самообучающийся конвейер',
          prompt: 'Проанализируй прошлые прогоны конвейера: какие этапы чаще всего падали, какие модели лучше справились. Предложи, чему конвейер должен «научиться» — правки промптов агентов и критерии перехода между этапами.',
          target: 'agent',
        },
        {
          id: 'beta-auto-plugins',
          title: '🧩 Авто-плагины под задачу',
          prompt: 'Подбери плагины и команды под мою задачу из установленного каталога Nexus: дай короткий список релевантных плагинов и объясни, какой шаг задачи каждый ускорит.',
          target: 'any',
        },
        {
          id: 'beta-time-travel',
          title: '⏪ Time-travel по прогонам',
          prompt: 'Покажи, как работает time-travel по прогонам агента: как откатиться к состоянию файлов после любого этапа, чем это отличается от обычного undo и когда это спасает задачу.',
          target: 'agent',
        },
        {
          id: 'beta-two-architects',
          title: '🏛 Совет двух архитекторов',
          prompt: 'Запусти параллельный план от двух архитекторов: модель A и модель B предлагают архитектуру независимо, затем синтезатор объединяет их в единый план.',
          target: 'agent',
        },
        {
          id: 'beta-project-guard',
          title: '🛡 Страж проекта',
          prompt: 'Выступи стражем проекта: проверь моё рабочее дерево на мусорные файлы, случайные секреты в коде, битые импорты и рассинхрон версий. Дай отчёт с приоритетами исправлений.',
          target: 'agent',
        },
        {
          id: 'beta-composer-gradient',
          title: '🌈 Тонкий градиент композера',
          prompt: 'Опиши эффект тонкого градиента вокруг композера Onix: в покое — спокойная градиентная рамка циан→индиго→фуксия, во время генерации градиент бежит по рамке синхронно с глазом, после ответа — короткое зелёное сяйво. Объясни, как это усиливает ощущение живого интерфейса.',
          target: 'any',
        },
        {
          id: 'beta-phone-eye-widget',
          title: '📱 Телефонный виджет-глаз',
          prompt: 'Объясни сценарий телефонного виджета-глаза: телефон показывает компактный статус Nexus (фаза глаза, идёт ли генерация, ошибки) без открытия приложения. Опиши, какие данные нужны виджету.',
          target: 'any',
        },
      ],
      hooks: ['onUpdateCheck', 'onTaskTemplates', 'onBeforeWriteFile'],
    },
  },
  {
    id: 'phone-link',
    name: '📱 Телефон',
    description: 'Подключение телефона к Nexus: приложение на телефоне показывает те же чаты и пишет в них, отвечает сама программа на компьютере. Без этого плагина вкладка «Телефон» скрыта, а сервер не работает. Код из 5 символов показан на компьютере (плюс QR), вводится на телефоне.',
    enabled: false,
    builtin: true,
    source: 'builtin',
    version: '1.0.0',
    author: 'Onix',
    permissions: ['phoneServer'],
    contributes: { hooks: ['onPhoneConnect'] },
  },
  {
    id: 'export',
    name: 'Экспорт файла',
    description: 'Добавляет кнопку «Скачать» для финального файла с правильным расширением.',
    enabled: true,
    builtin: true,
    source: 'builtin',
    version: '1.0.0',
    author: 'Onix',
    permissions: ['export'],
    contributes: { hooks: ['onExport'] },
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  providers: DEFAULT_PROVIDERS,
  agents: DEFAULT_AGENTS,
  plugins: DEFAULT_PLUGINS,
  mcpServers: [
    { id: 'filesystem', name: 'Filesystem', enabled: false, transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] },
    { id: 'memory', name: 'Memory', enabled: false, transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
    { id: 'fetch-remote', name: 'Fetch (HTTP)', enabled: false, transport: 'http', url: 'http://localhost:8000/mcp' },
  ],
  skills: [
    {
      id: 'code-review',
      name: 'Ревью кода',
      description: 'Проверяет код по чек-листу и предлагает правки',
      enabled: true,
      steps: [
        'Проанализируй код ниже: найди ошибки, уязвимости и места для упрощения.',
        'Сгруппируй замечания по критичности (критично / желательно / косметика) с указанием строк.',
        'Предложи исправленную версию целиком.',
      ],
    },
    {
      id: 'ship-check',
      name: 'Проверка перед релизом',
      description: 'Готовит чек-лист релиза и план проверки',
      enabled: true,
      steps: [
        'Составь чек-лист проверки перед релизом по задаче.',
        'Укажи риски и план отката, если что-то пойдёт не так.',
        'Сформулируй критерии готовности к публикации.',
      ],
    },
  ],
  activeChatModel: { provider: 'gemini', model: 'gemini-2.5-flash' },
  reasoningEffort: 'default',
  theme: 'dark',
  accentColor: '#5b8cff',
  uiDensity: 'comfortable',
  uiFontSize: 14,
  editorFontSize: 13,
  eyeReadingShortSec: 1.0,
  eyeReadingLongSec: 3.5,
  chatAutoPickBeforeSend: true,
  compareSecondModel: { provider: 'gemini', model: 'gemini-2.5-flash-lite' },
  autoCheckAgentsBeforeRun: true,
};

export function createSession(mode: 'chat' | 'agent', title?: string): ChatSession {
  const now = Date.now();
  return {
    id: 's_' + Math.random().toString(36).slice(2, 10),
    title: title || (mode === 'chat' ? 'Новый чат' : 'Новая задача агента'),
    mode,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function uid(prefix = 'id'): string {
  return prefix + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
