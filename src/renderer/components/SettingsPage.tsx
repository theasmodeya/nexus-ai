import React, { useMemo, useState } from 'react';
import { Eye, Globe, Minus, Plug, Plus, Puzzle, Sparkles, Trash2 } from 'lucide-react';
import { AppSettings, ChatSession, ProviderConfig, ProviderId } from '../types';

export default function SettingsPage(props: {
  settings: AppSettings;
  currentVersion?: string;
  onShowWhatsNew?: () => void;
  onThemeChange?: (theme: 'dark' | 'light') => void;
  onAppearanceChange?: (patch: Partial<AppSettings>) => void;
  sessions?: ChatSession[];
  onExportBackup?: (includeKeys: boolean) => void;
  onImportBackup?: (file: File) => void;
  updateProvider: (id: ProviderId, patch: Partial<ProviderConfig>) => void;
  onTest: (p: ProviderConfig) => void;
  onLoadModels: (p: ProviderConfig) => void;
  testStatus: Record<string, { ok?: boolean; msg?: string; loading?: boolean }>;
  modelsStatus: Record<string, { ok?: boolean; msg?: string; loading?: boolean }>;
}) {
  const { settings, currentVersion, onShowWhatsNew, onThemeChange, onAppearanceChange, sessions, onExportBackup, onImportBackup, updateProvider, onTest, onLoadModels, testStatus, modelsStatus } = props;
  const [newModels, setNewModels] = useState<Record<string, string>>({});
  const [modelFilters, setModelFilters] = useState<Record<string, string>>({});
  const [includeKeys, setIncludeKeys] = useState(false);
  // Локальный текст числовых полей: поле можно стереть и ввести заново, кламп — только при потере фокуса.
  const [numDrafts, setNumDrafts] = useState<Record<string, string>>({});
  const numVal = (key: string, fallback: number) => numDrafts[key] ?? String(fallback);
  const numSetDraft = (key: string, text: string) => setNumDrafts((prev) => ({ ...prev, [key]: text }));
  const numCommit = (key: string, text: string, min: number, max: number, apply: (v: number) => void) => {
    const v = Number(text.replace(',', '.'));
    if (Number.isFinite(v)) apply(Math.min(max, Math.max(min, v)));
    setNumDrafts((prev) => { const next = { ...prev }; delete next[key]; return next; });
  };
  const stats = useMemo(() => {
    let tokens = 0;
    let cost = 0;
    let answers = 0;
    const byModel = new Map<string, { tokens: number; cost: number }>();
    const days: { label: string; tokens: number; cost: number }[] = [];
    const dayMap = new Map<string, { tokens: number; cost: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toDateString();
      dayMap.set(key, { tokens: 0, cost: 0 });
      days.push({ label: d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric' }), tokens: 0, cost: 0 });
    }
    const dayIndex = new Map(days.map((d, i) => [new Date(Date.now() - (6 - i) * 86400000).toDateString(), i]));
    void dayMap;
    for (const s of sessions || []) {
      for (const m of s.messages) {
        if (!m.usage) continue;
        answers++;
        tokens += m.usage.totalTokens || 0;
        cost += m.usage.costUsd || 0;
        const modelKey = m.model || 'неизвестно';
        const cur = byModel.get(modelKey) || { tokens: 0, cost: 0 };
        cur.tokens += m.usage.totalTokens || 0;
        cur.cost += m.usage.costUsd || 0;
        byModel.set(modelKey, cur);
        const idx = dayIndex.get(new Date(m.createdAt).toDateString());
        if (idx !== undefined) {
          days[idx].tokens += m.usage.totalTokens || 0;
          days[idx].cost += m.usage.costUsd || 0;
        }
      }
    }
    const maxTokens = Math.max(1, ...days.map((d) => d.tokens));
    return { tokens, cost, answers, days, maxTokens, byModel: Array.from(byModel.entries()).sort((a, b) => b[1].tokens - a[1].tokens) };
  }, [sessions]);
  return (
    <div className="panel-page">
      <h2>Настройки</h2>
      <p className="panel-desc">
        Подключи нейросети по API-ключам. Ключи хранятся локально на этом компьютере. 
        Для <b>Gemini</b> бесплатный ключ берётся в Google AI Studio. Для <b>Ollama</b> ключ не нужен — запусти Ollama локально.
      </p>

      <div className="settings-section">
        <h3>Провайдеры нейросетей</h3>
        {settings.providers.map((p) => {
          const st = testStatus[p.id];
          const hasKey = p.id === 'ollama' || (p.id === 'custom' && /localhost|127\.0\.0\.1/.test(p.baseUrl || '')) ? true : !!p.apiKey && p.apiKey.trim().length > 5;
          return (
            <div className="provider-card" key={p.id}>
              <div className="provider-card-head">
                <div className="provider-name">
                  <span className={`provider-dot ${hasKey ? 'on' : ''}`} />
                  {p.name}
                  {p.id === 'ollama' && <span className="plugin-tag">локально</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {st?.msg && <span className={`status-pill ${st.ok ? 'ok' : st.loading ? '' : 'err'}`}>{st.loading ? 'Проверка...' : st.msg}</span>}
                  <label className="toggle" title="Включить провайдера">
                    <input type="checkbox" checked={p.enabled} onChange={(e) => updateProvider(p.id, { enabled: e.target.checked })} />
                    <span className="toggle-slider" />
                  </label>
                </div>
              </div>
              <div className="provider-row">
                <input
                  className="input"
                  type="password"
                  placeholder={p.id === 'ollama' ? 'Ключ не нужен (локальная модель)' : `API-ключ ${p.name}`}
                  value={p.apiKey}
                  onChange={(e) => updateProvider(p.id, { apiKey: e.target.value })}
                  disabled={p.id === 'ollama'}
                />
                <button className="btn" onClick={() => onTest(p)} disabled={st?.loading || (!hasKey && p.id !== 'ollama')}>
                  Проверить
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
                <span className="small-muted" style={{ marginTop: 0, whiteSpace: 'nowrap' }}>Base URL:</span>
                <input
                  className="input"
                  style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}
                  value={p.baseUrl}
                  onChange={(e) => updateProvider(p.id, { baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                />
              </div>
              <details style={{ marginTop: 8 }}>
                <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-muted)' }}>
                  Модели провайдера: {p.models.length} шт.
                </summary>
                <input
                  className="input"
                  style={{ marginTop: 8, padding: '7px 10px', fontSize: 12 }}
                  placeholder="Найти модель в списке…"
                  value={modelFilters[p.id] || ''}
                  onChange={(e) => setModelFilters((prev) => ({ ...prev, [p.id]: e.target.value }))}
                />
                {modelsStatus[p.id]?.loading && (
                  <div aria-label="Загрузка моделей">
                    <div className="skeleton-line" style={{ width: '82%' }} />
                    <div className="skeleton-line" style={{ width: '64%' }} />
                    <div className="skeleton-line" style={{ width: '74%' }} />
                  </div>
                )}
                <div className="provider-models-list">
                  {p.models
                    .filter((m) => !(modelFilters[p.id] || '').trim() || m.toLowerCase().includes((modelFilters[p.id] || '').trim().toLowerCase()))
                    .slice(0, 200)
                    .map((m) => (
                      <span key={m} className="provider-model-chip">{m}</span>
                    ))}
                  {p.models.filter((m) => !(modelFilters[p.id] || '').trim() || m.toLowerCase().includes((modelFilters[p.id] || '').trim().toLowerCase())).length === 0 && (
                    <span className="small-muted">Ничего не найдено.</span>
                  )}
                </div>
              </details>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <input
                  className="input"
                  placeholder="Добавить модель вручную (например gemini-2.5-pro)"
                  value={newModels[p.id] || ''}
                  onChange={(e) => setNewModels((prev) => ({ ...prev, [p.id]: e.target.value }))}
                />
                <button
                  className="btn"
                  onClick={() => {
                    const m = (newModels[p.id] || '').trim();
                    if (!m) return;
                    if (!p.models.includes(m)) updateProvider(p.id, { models: [...p.models, m] });
                    setNewModels((prev) => ({ ...prev, [p.id]: '' }));
                  }}
                >
                  Добавить
                </button>
                <button className="btn" onClick={() => onLoadModels(p)} disabled={modelsStatus[p.id]?.loading || (p.id !== 'ollama' && !p.apiKey)}>
                  {modelsStatus[p.id]?.loading ? 'Загрузка...' : 'Загрузить модели'}
                </button>
              </div>
              {modelsStatus[p.id]?.msg && (
                <div className={`small-muted ${modelsStatus[p.id]?.ok ? '' : 'warn'}`} style={{ marginTop: 8, color: modelsStatus[p.id]?.ok ? '#7ee2b2' : '#f2a0a0' }}>
                  {modelsStatus[p.id]?.msg}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="settings-section">
        <h3>Как это работает</h3>
        <div className="provider-card" style={{ lineHeight: 1.7, color: '#d2d8e5' }}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li><b>Gemini</b> — быстрый бесплатный старт. Ключ: <span style={{ color: '#9aaeff' }}>aistudio.google.com</span> → Get API key.</li>
            <li><b>OpenAI</b> — GPT-4o / GPT-4o-mini. Ключ: platform.openai.com.</li>
            <li><b>OpenRouter</b> — один ключ на много моделей (Claude, DeepSeek, Llama и др.).</li>
            <li><b>Ollama</b> — локально, бесплатно, без интернета. Установи Ollama и запусти модель (<code>ollama run llama3.2</code>).</li>
          </ul>
          <div className="small-muted" style={{ marginTop: 10 }}>
            В режиме <b>Агент / Код</b> ты можешь назначить разную нейросеть на каждый этап (Кодировщик / Проверяющий / Исправлятор) в разделе «Агенты».
          </div>
        </div>
      </div>

      <div className="settings-section">
        <h3>Коннекторы (MCP)</h3>
        <div className="small-muted" style={{ marginBottom: 10 }}>Внешние серверы инструментов, как у Claude/OpenCode. По умолчанию выключены. Команда <code>/mcps</code> в чате показывает включённые.</div>
        {(settings.mcpServers || []).map((s) => (
          <div className="provider-card" key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <label className="toggle" title="Включить коннектор">
              <input
                type="checkbox"
                checked={s.enabled}
                onChange={(e) => onAppearanceChange?.({ mcpServers: (settings.mcpServers || []).map((x) => (x.id === s.id ? { ...x, enabled: e.target.checked } : x)) })}
              />
              <span className="toggle-slider" />
            </label>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontWeight: 650 }}>{s.transport === 'http' ? <Globe size={15} style={{ verticalAlign: -2, marginRight: 5 }} /> : <Plug size={15} style={{ verticalAlign: -2, marginRight: 5 }} />}{s.name}</div>
              <div className="small-muted" style={{ marginTop: 2 }}>
                {s.transport === 'http' ? `HTTP · ${s.url || ''}` : `stdio · ${s.command || ''} ${(s.args || []).join(' ')}`.trim()}
              </div>
            </div>
            <span className={`status-pill ${s.enabled ? 'ok' : ''}`}>{s.enabled ? 'Включён' : 'Выключен'}</span>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button
            className="btn"
            onClick={() => {
              const id = `mcp-${Date.now()}`;
              onAppearanceChange?.({ mcpServers: [...(settings.mcpServers || []), { id, name: 'Новый коннектор', enabled: false, transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] }] });
            }}
          >
            <Plus size={15} style={{ verticalAlign: -2, marginRight: 4 }} />Добавить stdio-коннектор
          </button>
          <button
            className="btn"
            onClick={() => {
              const id = `mcp-http-${Date.now()}`;
              onAppearanceChange?.({ mcpServers: [...(settings.mcpServers || []), { id, name: 'Новый HTTP-коннектор', enabled: false, transport: 'http', url: 'http://localhost:8000/mcp' }] });
            }}
          >
            <Plus size={15} style={{ verticalAlign: -2, marginRight: 4 }} />Добавить HTTP-коннектор
          </button>
        </div>
      </div>

      <div className="settings-section">
        <h3>Скиллы / навыки</h3>
        <div className="small-muted" style={{ marginBottom: 10 }}>Многошаговые инструкции: каждый включённый скилл доступен командой <code>/скилл</code> в чате и агенте (как в OpenCode/Claude). Шаги выполняются по порядку.</div>
        {(settings.skills || []).map((sk) => (
          <div className="provider-card" key={sk.id}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <label className="toggle" title="Включить скилл">
                <input type="checkbox" checked={sk.enabled} onChange={(e) => onAppearanceChange?.({ skills: (settings.skills || []).map((x) => (x.id === sk.id ? { ...x, enabled: e.target.checked } : x)) })} />
                <span className="toggle-slider" />
              </label>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ fontWeight: 650 }}><Puzzle size={15} style={{ verticalAlign: -2, marginRight: 5 }} />{sk.name} <span className="small-muted" style={{ fontWeight: 400 }}>/скилл</span></div>
                <div className="small-muted" style={{ marginTop: 2 }}>{sk.description}</div>
              </div>
              <span className="status-pill">{sk.steps.length} шаг.</span>
              <button
                className="btn ghost"
                title="Удалить скилл"
                onClick={() => onAppearanceChange?.({ skills: (settings.skills || []).filter((x) => x.id !== sk.id) })}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <ol style={{ margin: '10px 0 0 18px', paddingLeft: 6, lineHeight: 1.7, color: '#cfd6e5' }}>
              {sk.steps.map((step, i) => (
                <li key={`${sk.id}-${i}`}>
                  <textarea
                    className="input"
                    style={{ width: '100%', minHeight: 30, marginBottom: 4 }}
                    value={step}
                    onChange={(e) => onAppearanceChange?.({ skills: (settings.skills || []).map((x) => (x.id === sk.id ? { ...x, steps: x.steps.map((s2, j) => (j === i ? e.target.value : s2)) } : x)) })}
                  />
                </li>
              ))}
            </ol>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button
                className="btn ghost"
                onClick={() => onAppearanceChange?.({ skills: (settings.skills || []).map((x) => (x.id === sk.id ? { ...x, steps: [...x.steps, 'Новый шаг'] } : x)) })}
              >
                <Plus size={14} style={{ verticalAlign: -2, marginRight: 4 }} />Шаг
              </button>
              <button
                className="btn ghost"
                onClick={() => onAppearanceChange?.({ skills: (settings.skills || []).map((x) => (x.id === sk.id ? { ...x, steps: x.steps.slice(0, -1) } : x)) })}
                disabled={sk.steps.length <= 1}
              >
                <Minus size={14} style={{ verticalAlign: -2, marginRight: 4 }} />Шаг
              </button>
            </div>
          </div>
        ))}
        <button
          className="btn"
          onClick={() => {
            const id = `skill-${Date.now()}`;
            onAppearanceChange?.({ skills: [...(settings.skills || []), { id, name: 'Новый скилл', description: 'Описание скилла', enabled: true, steps: ['Первый шаг скилла'] }] });
          }}
          style={{ marginTop: 10 }}
        >
          <Plus size={15} style={{ verticalAlign: -2, marginRight: 4 }} />Добавить скилл
        </button>
      </div>

      <div className="settings-section">
        <h3>Тема оформления</h3>
        <div className="provider-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 650 }}>Тема интерфейса</div>
            <div className="small-muted" style={{ marginTop: 4 }}>Тёмная — по умолчанию. Светлая меняет фон и панели (терминал и код остаются тёмными).</div>
          </div>
          <select
            className="model-select"
            style={{ minWidth: 180 }}
            value={settings.theme || 'dark'}
            onChange={(e) => onThemeChange?.(e.target.value === 'light' ? 'light' : 'dark')}
          >
            <option value="dark">Тёмная</option>
            <option value="light">Светлая</option>
          </select>
        </div>
        <div className="provider-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 650, minWidth: 150 }}>Акцентный цвет</span>
            {['#5b8cff', '#8b5cf6', '#ff66b2', '#14b8a6', '#f97316', '#22c55e'].map((c) => (
              <button
                key={c}
                title={c}
                onClick={() => onAppearanceChange?.({ accentColor: c })}
                style={{
                  width: 26, height: 26, borderRadius: '50%', background: c, cursor: 'pointer',
                  border: (settings.accentColor || '#5b8cff') === c ? '2px solid #fff' : '2px solid transparent',
                  boxShadow: (settings.accentColor || '#5b8cff') === c ? `0 0 0 2px ${c}` : 'none',
                }}
              />
            ))}
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              Плотность:
              <select className="model-select" style={{ minWidth: 150 }} value={settings.uiDensity || 'comfortable'} onChange={(e) => onAppearanceChange?.({ uiDensity: e.target.value === 'compact' ? 'compact' : 'comfortable' })}>
                <option value="comfortable">Обычная</option>
                <option value="compact">Компактная</option>
              </select>
            </label>
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              Шрифт интерфейса:
              <input type="number" min={12} max={18} step={1} className="input" style={{ width: 76 }} value={numVal('uiFontSize', settings.uiFontSize ?? 14)} onChange={(e) => numSetDraft('uiFontSize', e.target.value)} onBlur={(e) => numCommit('uiFontSize', e.target.value, 12, 18, (v) => onAppearanceChange?.({ uiFontSize: v }))} />
            </label>
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              Шрифт редактора:
              <input type="number" min={11} max={20} step={1} className="input" style={{ width: 76 }} value={numVal('editorFontSize', settings.editorFontSize ?? 13)} onChange={(e) => numSetDraft('editorFontSize', e.target.value)} onBlur={(e) => numCommit('editorFontSize', e.target.value, 11, 20, (v) => onAppearanceChange?.({ editorFontSize: v }))} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontWeight: 650 }}><Eye size={15} style={{ verticalAlign: -2, marginRight: 5 }} />Глаз читает сообщение:</span>
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              короткое
              <input type="number" min={0.3} max={10} step={0.1} className="input" style={{ width: 84 }} value={numVal('eyeShort', settings.eyeReadingShortSec ?? 1.0)} onChange={(e) => numSetDraft('eyeShort', e.target.value)} onBlur={(e) => numCommit('eyeShort', e.target.value, 0.3, 10, (v) => onAppearanceChange?.({ eyeReadingShortSec: v }))} />
              с
            </label>
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              длинное
              <input type="number" min={0.3} max={10} step={0.1} className="input" style={{ width: 84 }} value={numVal('eyeLong', settings.eyeReadingLongSec ?? 3.5)} onChange={(e) => numSetDraft('eyeLong', e.target.value)} onBlur={(e) => numCommit('eyeLong', e.target.value, 0.3, 10, (v) => onAppearanceChange?.({ eyeReadingLongSec: v }))} />
              с
            </label>
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={settings.chatAutoPickBeforeSend ?? true} onChange={(e) => onAppearanceChange?.({ chatAutoPickBeforeSend: e.target.checked })} />
              Автоподбор модели в чате перед отправкой
            </label>
          </div>
        </div>
      </div>

      <div className="settings-section">
        <h3>Статистика токенов</h3>
        <div className="provider-card">
          {stats.answers === 0 ? (
            <div className="small-muted" style={{ marginTop: 0 }}>Пока нет данных usage от провайдеров. Сделай запрос в чате — здесь появится расход по дням и моделям.</div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', marginBottom: 14 }}>
                <div><div className="stats-big">~{stats.tokens.toLocaleString('ru-RU')}</div><div className="small-muted" style={{ marginTop: 2 }}>токенов всего</div></div>
                <div><div className="stats-big">~${stats.cost < 0.01 ? stats.cost.toFixed(4) : stats.cost.toFixed(3)}</div><div className="small-muted" style={{ marginTop: 2 }}>оценка цены</div></div>
                <div><div className="stats-big">{stats.answers}</div><div className="small-muted" style={{ marginTop: 2 }}>ответов с usage</div></div>
              </div>
              <div className="stats-bars">
                {stats.days.map((d) => (
                  <div key={d.label} className="stats-bar-col" title={`${d.label}: ~${d.tokens.toLocaleString('ru-RU')} токенов`}>
                    <div className="stats-bar" style={{ height: `${Math.max(3, Math.round((d.tokens / stats.maxTokens) * 100))}%` }} />
                    <div className="stats-bar-label">{d.label}</div>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 14 }}>
                {stats.byModel.map(([model, v]) => (
                  <div key={model} className="stats-model-row">
                    <span className="stats-model-name">{model}</span>
                    <span>~{v.tokens.toLocaleString('ru-RU')} ток. · ~${v.cost < 0.01 ? v.cost.toFixed(4) : v.cost.toFixed(3)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="settings-section">
        <h3>Резервная копия</h3>
        <div className="provider-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="small-muted" style={{ marginTop: 0 }}>
            Экспорт настроек и всех чатов в один JSON. Импорт заменит текущие настройки и сессии (ключи из бэкапа без ключей не затирают нынешние).
          </div>
          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={includeKeys} onChange={(e) => setIncludeKeys(e.target.checked)} />
            Включить API-ключи в экспорт (хранить файл бережно!)
          </label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => onExportBackup?.(includeKeys)}>⬇ Экспорт бэкапа (JSON)</button>
            <label className="btn" style={{ cursor: 'pointer' }}>
              ⬆ Импорт бэкапа…
              <input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportBackup?.(f); e.target.value = ''; }} />
            </label>
          </div>
        </div>
      </div>

      <div className="settings-section">
        <h3>Версия приложения</h3>
        <div className="provider-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 650 }}>Onix v{currentVersion || settings.lastSeenVersion || '—'}</div>
            <div className="small-muted" style={{ marginTop: 4 }}>Окно «Что нового» показывается один раз при первом запуске новой версии.</div>
          </div>
          {onShowWhatsNew && (
            <button className="btn" onClick={onShowWhatsNew}><Sparkles size={14} style={{ verticalAlign: -2, marginRight: 4 }} />Что нового</button>
          )}
        </div>
      </div>
    </div>
  );
}
