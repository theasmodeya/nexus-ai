import React from 'react';
import { AlertTriangle, Ban, CheckCircle2, ChevronDown, Gem, Home, KeyRound, Loader2, PiggyBank, Plus, Search, Sparkles, Store, Trash2, XCircle } from 'lucide-react';
import { AgentProfile, AppSettings } from '../types';
import { providerHasKey } from '../lib/providers';
import { AGENT_PRESETS, agentCategories, presetToAgent } from '../lib/agentPresets';
import AnimatedContent from './reactbits/AnimatedContent';
import BlurText from './reactbits/BlurText';

function statusPill(agent: AgentProfile): { cls: string; label: string } {
  const time = agent.modelCheckedAt ? new Date(agent.modelCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  switch (agent.modelStatus) {
    case 'checking':
      return { cls: 'warn', label: 'Проверяется...' };
    case 'ok':
      return { cls: 'ok', label: `Доступна${time ? ' · ' + time : ''}` };
    case 'not_found':
      return { cls: 'err', label: `Недоступна (404)${time ? ' · ' + time : ''}` };
    case 'temp_unavailable':
      return { cls: 'warn', label: `Временно недоступна (429/503)${time ? ' · ' + time : ''}` };
    case 'no_key':
      return { cls: 'err', label: 'Нет API-ключа' };
    case 'auth':
      return { cls: 'err', label: 'Ключ отклонён (401/403)' };
    case 'cancelled':
      return { cls: 'warn', label: `Проверка отменена${time ? ' · ' + time : ''}` };
    case 'error':
      return { cls: 'err', label: `Ошибка проверки${time ? ' · ' + time : ''}` };
    default:
      return { cls: '', label: 'Не проверялась' };
  }
}

function StatusPillIcon({ cls, status }: { cls: string; status?: AgentProfile['modelStatus'] }) {
  const style = { verticalAlign: -3, marginRight: 4 } as const;
  if (status === 'checking') return <Loader2 size={13} className="lucide-spin" style={style} />;
  if (cls === 'ok') return <CheckCircle2 size={13} style={style} />;
  if (cls === 'err') return status === 'cancelled' ? <Ban size={13} style={style} /> : status === 'no_key' || status === 'auth' ? <KeyRound size={13} style={style} /> : <XCircle size={13} style={style} />;
  if (cls === 'warn') return <AlertTriangle size={13} style={style} />;
  return null;
}

function TemperatureField(props: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = React.useState(String(props.value));
  React.useEffect(() => {
    setText(String(props.value));
  }, [props.value]);
  function commit() {
    const parsed = Number(text.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setText(String(props.value));
      return;
    }
    const clamped = Math.min(1.5, Math.max(0, parsed));
    const rounded = Math.round(clamped * 10) / 10;
    props.onChange(rounded);
    setText(String(rounded));
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export default function AgentsPage(props: {
  settings: AppSettings;
  updateAgent: (key: string, patch: Partial<AgentProfile>) => void;
  onAddAgent?: (agent: AgentProfile) => void;
  onAddAgents?: (agents: AgentProfile[]) => number;
  onAutoPickForTask?: (task: string) => Promise<{ added: string[]; error?: string }>;
  onDeleteAgent?: (key: string) => void;
  onAutoPickAgent: (key: string) => void;
  onAutoPickAll: () => void;
  picking: Record<string, boolean>;
  onToggleAutoCheck: (value: boolean) => void;
  onApplyPreset?: (kind: 'economy' | 'quality' | 'local') => void;
}) {
  const { settings, updateAgent, onAddAgent, onAddAgents, onAutoPickForTask, onDeleteAgent, onAutoPickAgent, onAutoPickAll, picking, onToggleAutoCheck, onApplyPreset } = props;
  const autoCheck = settings.autoCheckAgentsBeforeRun ?? true;
  const anyPicking = Object.values(picking).some(Boolean);

  // Форма нового агента
  const firstProvider = settings.providers[0];
  const [newLabel, setNewLabel] = React.useState('');
  const [newDesc, setNewDesc] = React.useState('');
  const [newProvider, setNewProvider] = React.useState<string>(firstProvider?.id || 'gemini');
  const [newRole, setNewRole] = React.useState<AgentProfile['role']>('custom');
  const [newPrompt, setNewPrompt] = React.useState('Ты — специализированный этап конвейера. Выполни свою часть задачи и верни результат целиком.');
  const newProvObj = settings.providers.find((p) => p.id === newProvider) || firstProvider;
  const [newModel, setNewModel] = React.useState<string>('');
  const newModelValue = newModel && newProvObj?.models.includes(newModel) ? newModel : (newProvObj?.models[0] || '');

  function submitNewAgent() {
    const label = newLabel.trim();
    if (!label || !onAddAgent) return;
    onAddAgent({
      id: `custom-${Date.now()}`,
      role: newRole,
      label,
      description: newDesc.trim() || 'Пользовательский этап конвейера',
      provider: (newProvider || firstProvider?.id || 'gemini') as AgentProfile['provider'],
      model: newModelValue,
      temperature: 0.7,
      systemPrompt: newPrompt.trim() || 'Выполни свою часть задачи и верни результат целиком.',
      enabled: true,
      modelStatus: 'unknown',
    });
    setNewLabel('');
    setNewDesc('');
  }

  // Магазин агентов — в самом начале страницы, сворачивается одним кликом (состояние запоминается).
  const [storeOpen, setStoreOpen] = React.useState<boolean>(() => {
    try { return localStorage.getItem('onix-agent-store-open') !== '0'; } catch { return true; }
  });
  React.useEffect(() => {
    try { localStorage.setItem('onix-agent-store-open', storeOpen ? '1' : '0'); } catch {}
  }, [storeOpen]);

  // Каталог 24 агентов: выбор чекбоксами + навык автоподбора нейросетью
  const [selectedSlugs, setSelectedSlugs] = React.useState<string[]>([]);
  const [autoTask, setAutoTask] = React.useState('');
  const [autoBusy, setAutoBusy] = React.useState(false);
  const [autoResult, setAutoResult] = React.useState<string>('');

  function isPresetAdded(slug: string): boolean {
    return settings.agents.some((a) => a.id === `preset-${slug}`);
  }

  function togglePreset(slug: string) {
    setSelectedSlugs((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]));
  }

  function addSelectedPresets() {
    if (!onAddAgents || !selectedSlugs.length) return;
    const list = AGENT_PRESETS
      .filter((p) => selectedSlugs.includes(p.slug) && !isPresetAdded(p.slug))
      .map((p) => presetToAgent(p, settings.activeChatModel.provider, settings.activeChatModel.model));
    onAddAgents(list);
    setSelectedSlugs([]);
  }

  async function runAutoPick() {
    if (!onAutoPickForTask || !autoTask.trim() || autoBusy) return;
    setAutoBusy(true);
    setAutoResult('');
    try {
      const res = await onAutoPickForTask(autoTask);
      setAutoResult(res.error ? res.error : `Добавлено в цепочку: ${res.added.join(', ')}`);
      if (!res.error) setAutoTask('');
    } finally {
      setAutoBusy(false);
    }
  }

  return (
    <div className="panel-page">
      <h2><BlurText text="Агенты конвейера" delay={70} /></h2>
      <p className="panel-desc">
        Агенты работают по цепочке в порядке списка: результат каждого этапа передаётся следующему. В файл записывается только финальный результат последнего этапа. Можно добавлять своих агентов (они появятся в конце цепочки) — для каждого выбираются своя модель, температура и системная инструкция.
      </p>

      <AnimatedContent distance={24}>
      <div className="provider-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Store size={19} />
          <div style={{ fontWeight: 650 }}>Магазин агентов — 24 специалиста</div>
          <span className="small-muted" style={{ marginTop: 0 }}>выбрано: {selectedSlugs.length}</span>
          <button
            className="btn ghost"
            onClick={() => setStoreOpen((v) => !v)}
            title={storeOpen ? 'Скрыть магазин агентов' : 'Показать магазин агентов'}
            style={{ marginLeft: 'auto' }}
          >
            {storeOpen ? 'Скрыть' : 'Показать'}{' '}
            <ChevronDown size={15} style={{ transform: storeOpen ? 'rotate(180deg)' : 'none', transition: 'transform .18s ease', verticalAlign: -3 }} />
          </button>
        </div>
        <div className="small-muted" style={{ marginTop: 4, marginBottom: storeOpen ? 12 : 0 }}>Отметь нужных агентов чекбоксами и нажми «Добавить выбранных» — они встанут в конец цепочки со своей моделью (активной в чате), промпт можно поправить в карточке ниже.</div>
        {storeOpen && (<>

        <div style={{ border: '1px solid var(--border-soft)', borderRadius: 12, padding: 12, marginBottom: 14, background: 'rgba(255,255,255,0.03)' }}>
          <div style={{ fontWeight: 650, marginBottom: 4 }}><Sparkles size={16} style={{ verticalAlign: -3, marginRight: 6 }} />Навык: нейросеть подберёт агентов сама</div>
          <div className="small-muted" style={{ marginTop: 0, marginBottom: 8 }}>Опиши задачу — модель посмотрит каталог и возьмёт себе нужных специалистов (до 5), они добавятся в цепочку автоматически.</div>
          <textarea
            value={autoTask}
            onChange={(e) => setAutoTask(e.target.value)}
            placeholder="Например: напиши сайт-визитку кофейни с меню и формой брони, проверь код и добавь тесты"
            rows={2}
          />
          <button className="btn primary" onClick={() => void runAutoPick()} disabled={autoBusy || !autoTask.trim() || !onAutoPickForTask} style={{ marginTop: 10 }}>
            {autoBusy ? <><Loader2 size={15} className="lucide-spin" style={{ verticalAlign: -3, marginRight: 6 }} />Нейросеть выбирает агентов…</> : <><Sparkles size={15} style={{ verticalAlign: -3, marginRight: 6 }} />Подобрать агентов нейросетью</>}
          </button>
          {autoResult && <div className="small-muted" style={{ marginTop: 8 }}>{autoResult}</div>}
        </div>

        {agentCategories().map((cat) => (
          <div key={cat} style={{ marginBottom: 12 }}>
            <div className="small-muted" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 6 }}>{cat}</div>
            {AGENT_PRESETS.filter((p) => p.category === cat).map((p) => {
              const added = isPresetAdded(p.slug);
              return (
                <label key={p.slug} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: 9, cursor: added ? 'default' : 'pointer', opacity: added ? 0.75 : 1 }}>
                  <input type="checkbox" checked={added || selectedSlugs.includes(p.slug)} disabled={added} onChange={() => togglePreset(p.slug)} />
                  <span style={{ fontWeight: 650, whiteSpace: 'nowrap' }}>{p.label}</span>
                  <span className="small-muted" style={{ marginTop: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.description}</span>
                  {added && <span className="status-pill ok" style={{ marginLeft: 'auto' }}>Добавлен</span>}
                </label>
              );
            })}
          </div>
        ))}
        <button className="btn primary" onClick={addSelectedPresets} disabled={!selectedSlugs.length || !onAddAgents} style={{ marginTop: 4 }}>
          <Plus size={15} style={{ verticalAlign: -3, marginRight: 2 }} /> Добавить выбранных{selectedSlugs.length ? ` (${selectedSlugs.length})` : ''}
        </button>
        </>)}
      </div>
      </AnimatedContent>

      <div className="provider-card" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 220, flex: 1 }}>
          <div style={{ fontWeight: 650, marginBottom: 4 }}>Пресеты в один клик</div>
          <div className="small-muted" style={{ marginTop: 0 }}>Назначить все три модели одной кнопкой (промпты и температуру не трогаем).</div>
        </div>
        <button className="btn" onClick={() => onApplyPreset?.('economy')}><PiggyBank size={15} style={{ verticalAlign: -3, marginRight: 4 }} />Эконом <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>все на flash-lite</span></button>
        <button className="btn" onClick={() => onApplyPreset?.('quality')}><Gem size={15} style={{ verticalAlign: -3, marginRight: 4 }} />Качество <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>Pro / Sonnet / DeepSeek</span></button>
        <button className="btn" onClick={() => onApplyPreset?.('local')}><Home size={15} style={{ verticalAlign: -3, marginRight: 4 }} />Полностью локально <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>все на Ollama</span></button>
      </div>

      <div className="provider-card">
        <div style={{ fontWeight: 650, marginBottom: 4 }}><Plus size={16} style={{ verticalAlign: -3, marginRight: 6 }} />Добавить агента</div>
        <div className="small-muted" style={{ marginTop: 0, marginBottom: 12 }}>Новый агент встанет в конец цепочки конвейера и будет получать результат предыдущего этапа. Базовый тип задаёт стартовую роль (планировщик/код/ревью/исправление), дальше агент работает по своему промпту.</div>
        <div className="agent-grid">
          <div className="field">
            <label>Название</label>
            <input className="input" placeholder="Например: Тестировщик" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          </div>
          <div className="field">
            <label>Описание</label>
            <input className="input" placeholder="Что делает этот этап" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
          </div>
          <div className="field">
            <label>Базовый тип этапа</label>
            <select value={newRole} onChange={(e) => setNewRole(e.target.value as AgentProfile['role'])}>
              <option value="custom">Свой этап</option>
              <option value="coder">Кодировщик (пишет с нуля)</option>
              <option value="reviewer">Проверяющий (улучшает)</option>
              <option value="fixer">Исправлятор (чинит ошибки)</option>
            </select>
          </div>
          <div className="field">
            <label>Провайдер</label>
            <select value={newProvider} onChange={(e) => { setNewProvider(e.target.value); setNewModel(''); }}>
              {settings.providers.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Модель</label>
            <select value={newModelValue} onChange={(e) => setNewModel(e.target.value)}>
              {(newProvObj?.models || []).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field" style={{ marginTop: 4 }}>
          <label>Системная инструкция (промпт)</label>
          <textarea value={newPrompt} onChange={(e) => setNewPrompt(e.target.value)} rows={3} />
        </div>
        <button className="btn primary" onClick={submitNewAgent} disabled={!newLabel.trim() || !onAddAgent} style={{ marginTop: 10 }}>
          <Plus size={15} style={{ verticalAlign: -3, marginRight: 2 }} /> Добавить агента в цепочку
        </button>
      </div>

      <div className="provider-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 260, flex: 1 }}>
          <div style={{ fontWeight: 650, marginBottom: 4 }}>Автоподбор доступной модели</div>
          <div className="small-muted" style={{ marginTop: 0 }}>
            Программа проверит модели маленьким запросом и выберет ту, которая реально отвечает вашему ключу. Если модель недоступна (404) или временно занята (429/503) — попробует следующую из списка провайдера.
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10 }}>
            <label className="toggle" title="Проверять модели перед запуском конвейера">
              <input type="checkbox" checked={autoCheck} onChange={(e) => onToggleAutoCheck(e.target.checked)} />
              <span className="toggle-slider" />
            </label>
            <span style={{ fontSize: 13, color: '#cfd6e5' }}>Проверять доступность модели перед запуском конвейера</span>
          </div>
        </div>
        <button className="btn primary" onClick={onAutoPickAll} disabled={anyPicking}>
          {picking['__all'] ? <><Loader2 size={15} className="lucide-spin" style={{ verticalAlign: -3, marginRight: 6 }} />Подбираем...</> : <><Search size={15} style={{ verticalAlign: -3, marginRight: 6 }} />Подобрать всем агентам</>}
        </button>
      </div>

      {settings.agents.map((agent) => {
        const key = agent.id || agent.role;
        const provider = settings.providers.find((p) => p.id === agent.provider) || settings.providers[0];
        const pill = statusPill(agent);
        const hasKey = providerHasKey(provider);
        const isPicking = !!picking[key] || agent.modelStatus === 'checking';
        return (
          <div className="agent-card" key={key}>
            <div className="agent-card-head">
              <div style={{ flex: 1, minWidth: 220 }}>
                <input
                  className="input"
                  style={{ fontWeight: 650, marginBottom: 6, maxWidth: 340 }}
                  value={agent.label}
                  onChange={(e) => updateAgent(key, { label: e.target.value })}
                  title="Название этапа"
                />
                <input
                  className="input"
                  style={{ maxWidth: 520 }}
                  value={agent.description}
                  onChange={(e) => updateAgent(key, { description: e.target.value })}
                  title="Описание этапа"
                />
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                  <span className={`status-pill ${pill.cls}`}><StatusPillIcon cls={pill.cls} status={agent.modelStatus} />{pill.label}</span>
                  <span className="small-muted" style={{ marginTop: 0 }}>{provider.name} · {agent.model}</span>
                </div>
                {agent.modelStatusMessage && (
                  <div className="small-muted" style={{ marginTop: 6, maxWidth: 760 }}>{agent.modelStatusMessage}</div>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {agent.id && onDeleteAgent && (
                  <button className="btn ghost" title="Удалить этого агента из цепочки" onClick={() => onDeleteAgent(key)}><Trash2 size={14} style={{ verticalAlign: -2, marginRight: 4 }} />Удалить</button>
                )}
                <label className="toggle" title="Включить этап">
                <input type="checkbox" checked={agent.enabled} onChange={(e) => updateAgent(key, { enabled: e.target.checked })} />
                <span className="toggle-slider" />
                </label>
              </div>
            </div>

            <div className="agent-grid">
              <div className="field">
                <label>Провайдер</label>
                <select
                  value={agent.provider}
                  onChange={(e) => {
                    const nextProvider = e.target.value as any;
                    const prov = settings.providers.find((p) => p.id === nextProvider);
                    updateAgent(key, { provider: nextProvider, model: prov?.models[0] || agent.model, modelStatus: 'unknown', modelStatusMessage: undefined, modelCheckedAt: undefined });
                  }}
                >
                  {settings.providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Модель</label>
                <select value={agent.model} onChange={(e) => updateAgent(key, { model: e.target.value, modelStatus: 'unknown', modelStatusMessage: undefined, modelCheckedAt: undefined })}>
                  {provider.models.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                  {!provider.models.includes(agent.model) && <option value={agent.model}>{agent.model}</option>}
                </select>
              </div>
              <div className="field">
                <label>Температура ({agent.temperature})</label>
                <TemperatureField value={agent.temperature} onChange={(v) => updateAgent(key, { temperature: v })} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
              <button className="btn" onClick={() => onAutoPickAgent(key)} disabled={isPicking || anyPicking}>
                {isPicking ? <><Loader2 size={15} className="lucide-spin" style={{ verticalAlign: -3, marginRight: 6 }} />Проверяем модели...</> : <><Search size={15} style={{ verticalAlign: -3, marginRight: 6 }} />Подобрать доступную модель</>}
              </button>
              {!hasKey && (
                <span className="small-muted" style={{ marginTop: 0, color: '#e8c86a' }}>
                  Для {provider.name} не задан API-ключ — вставь его в Настройках, иначе автоподбор пропустит проверку.
                </span>
              )}
              {hasKey && (
                <span className="small-muted" style={{ marginTop: 0 }}>
                  Переберёт до 6 моделей провайдера сверху списка и остановится на первой рабочей.
                </span>
              )}
            </div>

            <div className="field">
              <label>Системная инструкция (промпт)</label>
              <textarea value={agent.systemPrompt} onChange={(e) => updateAgent(key, { systemPrompt: e.target.value })} />
            </div>
          </div>
        );
      })}

      <div className="provider-card" style={{ marginTop: 18, color: '#cfd6e5', lineHeight: 1.7 }}>
        <b>Совет:</b> можно поставить разные модели — например, Кодировщик: <code>Gemini</code>, Проверяющий: <code>GPT-4o</code> (через OpenRouter), Исправлятор: <code>DeepSeek</code>.
        Если у этапа нет API-ключа, он выполнится в демо-режиме, но цепочка продолжится.
        <div className="small-muted" style={{ marginTop: 8 }}>
          Проверка модели — это один короткий запрос. Результат запоминается на ~10 минут, поэтому три агента с одной моделью не тратят квоту повторно.
        </div>
      </div>
    </div>
  );
}
