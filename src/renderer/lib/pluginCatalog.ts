/**
 * Каталог плагинов Nexus: встроенный список + опциональный внешний индекс (JSON по HTTPS).
 * Записи с bundledExample / manifestUrl устанавливаются в один клик:
 * bundled — из папки plugins-examples внутри приложения,
 * manifestUrl — скачивается plugin.json и проходит валидацию в main-процессе.
 * Записи без способа установки — «идеи с GitHub»: их можно адаптировать как декларативные
 * pack'и; OpenCode-стиль JS-плагины (index.js без plugin.json) ставятся с v0.5.35.
 */
export interface CatalogEntry {
  /** ожидаемый id плагина (совпадает с id в plugin.json) */
  id: string;
  name: string;
  description: string;
  version?: string;
  author?: string;
  category: string;
  tags?: string[];
  /** прикольное/несерьёзное */
  fun?: boolean;
  /** страница репозитория (GitHub) — что это за плагин/идея */
  sourceUrl?: string;
  /** прямая HTTPS-ссылка на plugin.json для установки в один клик */
  manifestUrl?: string;
  /** папка в plugins-examples внутри приложения для установки в один клик */
  bundledExample?: string;
  /** откуда взята идея, если это адаптация OpenCode-плагина */
  ideaFrom?: string;
}

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const BUNDLED_RE = /^[a-z0-9][a-z0-9-]*$/;

function safeHttpsUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function cleanStr(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** Приводит сырую запись (например, из внешнего индекса) к CatalogEntry или null, если невалидна. */
export function sanitizeCatalogEntry(raw: unknown): CatalogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r: any = raw as any;
  const id = cleanStr(r.id, 80);
  if (!ID_RE.test(id) || id.includes('..')) return null;
  const name = cleanStr(r.name, 160);
  if (!name) return null;
  const entry: CatalogEntry = {
    id,
    name,
    description: cleanStr(r.description, 1200),
    category: cleanStr(r.category, 60) || 'Прочее',
  };
  const version = cleanStr(r.version, 40);
  if (version) entry.version = version;
  const author = cleanStr(r.author, 120);
  if (author) entry.author = author;
  if (r.fun === true) entry.fun = true;
  if (Array.isArray(r.tags)) {
    const tags = r.tags.filter((t: any) => typeof t === 'string').map((t: string) => t.trim().slice(0, 30)).filter(Boolean).slice(0, 12);
    if (tags.length) entry.tags = tags;
  }
  const sourceUrl = safeHttpsUrl(r.sourceUrl);
  if (sourceUrl) entry.sourceUrl = sourceUrl;
  const manifestUrl = safeHttpsUrl(r.manifestUrl);
  if (manifestUrl) entry.manifestUrl = manifestUrl;
  const bundledExample = cleanStr(r.bundledExample, 80);
  if (BUNDLED_RE.test(bundledExample)) entry.bundledExample = bundledExample;
  const ideaFrom = cleanStr(r.ideaFrom, 200);
  if (ideaFrom) entry.ideaFrom = ideaFrom;
  return entry;
}

/** Можно ли установить запись в один клик из каталога. */
export function isCatalogInstallable(entry: CatalogEntry): boolean {
  return !!(entry.bundledExample || entry.manifestUrl);
}

/** Внешние записи не перекрывают встроенные: встроенный побеждает по id. */
export function mergeCatalogEntries(bundled: CatalogEntry[], remote: CatalogEntry[]): CatalogEntry[] {
  const byId = new Map<string, CatalogEntry>();
  for (const e of bundled) byId.set(e.id, e);
  for (const e of remote) if (!byId.has(e.id)) byId.set(e.id, e);
  const order: string[] = [];
  for (const e of bundled) if (!order.includes(e.id)) order.push(e.id);
  for (const e of remote) if (!order.includes(e.id)) order.push(e.id);
  return order.map((id) => byId.get(id)!).filter(Boolean);
}

export function catalogCategories(entries: CatalogEntry[]): string[] {
  const cats = Array.from(new Set(entries.map((e) => e.category).filter(Boolean)));
  cats.sort((a, b) => a.localeCompare(b, 'ru'));
  return cats;
}

export function filterCatalogEntries(entries: CatalogEntry[], query: string, category: string): CatalogEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((e) => {
    if (category && e.category !== category) return false;
    if (!q) return true;
    const hay = [e.name, e.description, e.id, e.category, e.author || '', ...(e.tags || [])].join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export const BUNDLED_CATALOG: CatalogEntry[] = [
  {
    id: 'calculator-templates',
    name: 'Калькулятор: готовые шаблоны C++ / Python / C#',
    description: 'Стартовые шаблоны калькулятора на трёх языках для агента: быстрый старт задачи «напиши калькулятор» с рабочим кодом, а не с нуля.',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'Шаблоны',
    tags: ['cpp', 'python', 'csharp', 'примеры'],
    bundledExample: 'calculator-templates',
  },
  {
    id: 'code-review-pack',
    name: 'Code Review Pack: ревью по измерениям',
    description: 'Команды полного ревью кода: качество, безопасность, производительность, тесты, документация — с уровнями серьёзности и исправленными вариантами.',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'Ревью',
    tags: ['ревью', 'баги', 'упрощение'],
    bundledExample: 'code-review-pack',
    ideaFrom: 'sun-praise/opencode-review (OpenCode)',
  },
  {
    id: 'adversarial-review',
    name: 'Адвокат дьявола 🤺',
    description: 'Жёсткое adversarial-ревью: атакуй код как злоумышленник, добей граничными случаями и разнеси неявные допущения до того, как это сделает продакшн.',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'Ревью',
    tags: ['adversarial', 'edge-cases', 'безопасность'],
    bundledExample: 'adversarial-review',
    ideaFrom: 'capyBearista/opencode-plugins (OpenCode)',
  },
  {
    id: 'concise-code',
    name: 'Краткий код без воды (Chisle-style)',
    description: 'Самый короткий рабочий код и лаконичные ответы без вводных абзацев: экономит токены и время чтения. Включает «объясни простыми словами».',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'Стиль',
    tags: ['кратко', 'минимализм', 'экономия'],
    bundledExample: 'concise-code',
    ideaFrom: 'JayPokale/Chisle (OpenCode)',
  },
  {
    id: 'ponytail-style',
    name: 'Ленивый сеньор: минимум кода 🦥',
    description: 'Стиль «лучший код — тот, что не написан»: сначала стандартная библиотека и готовые решения, никаких абстракций «на будущее» и лишних файлов.',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'Стиль',
    tags: ['минимализм', 'ленивый сеньор', 'просто'],
    fun: true,
    bundledExample: 'ponytail-style',
    ideaFrom: 'ponytail (OpenCode-сообщество)',
  },
  {
    id: 'hello-commands',
    name: 'Привет-команды: объясни просто, план из 5 шагов',
    description: 'Быстрые команды для обычного чата: «Объясни как для новичка» и «Составь план из 5 шагов» — хорошие стартовые примеры того, как устроены плагины.',
    version: '0.1.0',
    author: 'Onix Examples',
    category: 'Промпты',
    tags: ['чат', 'объяснение', 'план'],
    bundledExample: 'hello-commands',
  },
  {
    id: 'session-handoff',
    name: 'Handoff: передача сессии и «запомни»',
    description: 'Команда «сделай сводку для продолжения в новой сессии» и быстрый способ записать важное в память проекта — чтобы следующая сессия не начиналась с нуля.',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'Память и сессии',
    tags: ['handoff', 'summary', 'память'],
    bundledExample: 'session-handoff',
    ideaFrom: 'joshuadavidthomas/opencode-handoff (OpenCode)',
  },
  {
    id: 'opencode-style',
    name: 'OpenCode-стиль JS-плагин: пример 🧩',
    description: 'Настоящий кодовый плагин в формате OpenCode (index.js, без plugin.json): slash-команды /review, /explain, /kratko, инструмент word-count и хук chat.message. Устанавливается одной кнопкой — образец для своих JS-плагинов.',
    version: '1.0.0',
    author: 'Onix Examples',
    category: 'OpenCode JS',
    tags: ['opencode', 'javascript', 'slash', 'хуки'],
    bundledExample: 'opencode-style',
  },
  // --- Идеи с GitHub: напрямую в Nexus не ставятся (нужен JS/MCP), но подходят как референс для будущих адаптаций ---
  {
    id: 'idea-warcraft-notifications',
    name: 'Warcraft-звуки при завершении задачи 🔔',
    description: 'Прикольный плагин OpenCode: вместо тихого уведомления — фирменные звуки Warcraft, когда агент закончил работу. В Nexus понадобится звуковой хук при завершении.',
    category: 'Идеи с GitHub',
    tags: ['звук', 'уведомления', 'фан'],
    fun: true,
    sourceUrl: 'https://github.com/pantheon-org/opencode-warcraft-notifications',
  },
  {
    id: 'idea-visualiser',
    name: 'Пиксель-офис для агентов 🎮',
    description: 'OpenCode-плагин, превращающий работу агентов в уютный 2D пиксель-офис: агенты работают, отдыхают и празднуют успех. Визуальный фан на тему нашего глаза и статус-бара.',
    category: 'Идеи с GitHub',
    tags: ['визуал', 'фан', 'агенты'],
    fun: true,
    sourceUrl: 'https://github.com/psinetron/opencode-visualiser',
  },
  {
    id: 'idea-quotes',
    name: 'Цитаты вместо подсказок на старте',
    description: 'OpenCode-плагин заменяет домашние советы на вдохновляющие цитаты. У нас на старте — приветствие и глаз: цитата одной строкой впишется легко.',
    category: 'Идеи с GitHub',
    tags: ['стартовый экран', 'фан'],
    fun: true,
    sourceUrl: 'https://github.com/aerovato/opencode-quotes-plugin',
  },
  {
    id: 'idea-context7',
    name: 'Context7: свежая документация библиотек',
    description: 'Официальный плагин документации: агент смотрит актуальные доки библиотек, а не выдумывает API по памяти. Для Nexus нужен MCP.',
    category: 'Идеи с GitHub',
    tags: ['документация', 'mcp', 'библиотеки'],
    sourceUrl: 'https://github.com/upstash/context7',
  },
  {
    id: 'idea-dynamic-context-pruning',
    name: 'Dynamic Context Pruning: чистка контекста',
    description: 'Плагин OpenCode, который вырезает устаревшие выводы инструментов из контекста и экономит токены — тот самый механизм, из-за которого «лимит резко обнуляется».',
    category: 'Идеи с GitHub',
    tags: ['токены', 'экономия', 'контекст'],
    sourceUrl: 'https://github.com/Tarquinen/opencode-dynamic-context-pruning',
  },
  {
    id: 'idea-envsitter-guard',
    name: 'Защита .env от утечек 🔒',
    description: 'Плагин, запрещающий агенту читать и редактировать .env-файлы и показывать секреты: видны только имена ключей и отпечатки, не значения.',
    category: 'Идеи с GitHub',
    tags: ['безопасность', 'секреты', 'env'],
    sourceUrl: 'https://github.com/boxpositron/envsitter-guard',
  },
  {
    id: 'idea-agent-notifications',
    name: 'Уведомления о завершении/ошибках (Win/Mac/Linux)',
    description: 'Десктопные и webhook-уведомления, когда сессия завершилась, спросила разрешения или упала с ошибкой — даже если окно Nexus свёрнуто.',
    category: 'Идеи с GitHub',
    tags: ['уведомления', 'windows'],
    sourceUrl: 'https://github.com/777genius/agent-notifications',
  },
  {
    id: 'idea-failover',
    name: 'Failover: ротация нескольких API-ключей',
    description: 'Плагин OpenCode с автоматической ротацией ключей провайдеров при rate-limit: ключ в карантине — запросы идут следующим. У Nexus сейчас по одному ключу на провайдера.',
    category: 'Идеи с GitHub',
    tags: ['ключи', 'rate-limit', 'провайдеры'],
    sourceUrl: 'https://github.com/bulutmuf/opencode-failover',
  },
  {
    id: 'idea-oh-my-opencode',
    name: 'Oh My OpenCode: оркестрация субагентами',
    description: 'Большой плагин OpenCode: фоновые агенты, LSP/AST-инструменты и готовые роли. У Nexus уже есть конвейер из трёх моделей — идеи параллельных задач оттуда сильные.',
    category: 'Идеи с GitHub',
    tags: ['субагенты', 'оркестрация', 'lsp'],
    sourceUrl: 'https://github.com/code-yeongyu/oh-my-opencode',
  },
];
