import React from 'react';
import { AgentProfile, AppSettings } from '../types';
import { providerHasKey } from '../lib/providers';

function statusPill(agent: AgentProfile): { cls: string; label: string } {
  const time = agent.modelCheckedAt ? new Date(agent.modelCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  switch (agent.modelStatus) {
    case 'checking':
      return { cls: 'warn', label: '⏳ Проверяется...' };
    case 'ok':
      return { cls: 'ok', label: `✅ Доступна${time ? ' · ' + time : ''}` };
    case 'not_found':
      return { cls: 'err', label: `❌ Недоступна (404)${time ? ' · ' + time : ''}` };
    case 'temp_unavailable':
      return { cls: 'warn', label: `⚠️ Временно недоступна (429/503)${time ? ' · ' + time : ''}` };
    case 'no_key':
      return { cls: 'err', label: '🔑 Нет API-ключа' };
    case 'auth':
      return { cls: 'err', label: '🔑 Ключ отклонён (401/403)' };
    case 'cancelled':
      return { cls: 'warn', label: `🛑 Проверка отменена${time ? ' · ' + time : ''}` };
    case 'error':
      return { cls: 'err', label: `⚠️ Ошибка проверки${time ? ' · ' + time : ''}` };
    default:
      return { cls: '', label: 'Не проверялась' };
  }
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
  updateAgent: (role: AgentProfile['role'], patch: Partial<AgentProfile>) => void;
  onAutoPickAgent: (role: AgentProfile['role']) => void;
  onAutoPickAll: () => void;
  picking: Record<string, boolean>;
  onToggleAutoCheck: (value: boolean) => void;
  onApplyPreset?: (kind: 'economy' | 'quality' | 'local') => void;
}) {
  const { settings, updateAgent, onAutoPickAgent, onAutoPickAll, picking, onToggleAutoCheck, onApplyPreset } = props;
  const autoCheck = settings.autoCheckAgentsBeforeRun ?? true;
  const anyPicking = Object.values(picking).some(Boolean);

  return (
    <div className="panel-page">
      <h2>Агенты конвейера</h2>
      <p className="panel-desc">
        Настрой 3 нейросети, которые работают по цепочке: <b>Кодировщик</b> пишет код → <b>Проверяющий</b> улучшает и сокращает → <b>Исправлятор</b> чинит ошибки.
        В файл записывается только финальный результат после 3-го этапа. Для каждого этапа можно выбрать свою модель и промпт.
      </p>

      <div className="provider-card" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 220, flex: 1 }}>
          <div style={{ fontWeight: 650, marginBottom: 4 }}>Пресеты в один клик</div>
          <div className="small-muted" style={{ marginTop: 0 }}>Назначить все три модели одной кнопкой (промпты и температуру не трогаем).</div>
        </div>
        <button className="btn" onClick={() => onApplyPreset?.('economy')}>💸 Эконом <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>все на flash-lite</span></button>
        <button className="btn" onClick={() => onApplyPreset?.('quality')}>💎 Качество <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>Pro / Sonnet / DeepSeek</span></button>
        <button className="btn" onClick={() => onApplyPreset?.('local')}>🏠 Полностью локально <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>все на Ollama</span></button>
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
          {picking['__all'] ? 'Подбираем...' : '🔎 Подобрать всем троим'}
        </button>
      </div>

      {settings.agents.map((agent) => {
        const provider = settings.providers.find((p) => p.id === agent.provider) || settings.providers[0];
        const pill = statusPill(agent);
        const hasKey = providerHasKey(provider);
        const isPicking = !!picking[agent.role] || agent.modelStatus === 'checking';
        return (
          <div className="agent-card" key={agent.role}>
            <div className="agent-card-head">
              <div>
                <div className="agent-card-title">{agent.label}</div>
                <div className="agent-card-desc">{agent.description}</div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                  <span className={`status-pill ${pill.cls}`}>{pill.label}</span>
                  <span className="small-muted" style={{ marginTop: 0 }}>{provider.name} · {agent.model}</span>
                </div>
                {agent.modelStatusMessage && (
                  <div className="small-muted" style={{ marginTop: 6, maxWidth: 760 }}>{agent.modelStatusMessage}</div>
                )}
              </div>
              <label className="toggle" title="Включить этап">
                <input type="checkbox" checked={agent.enabled} onChange={(e) => updateAgent(agent.role, { enabled: e.target.checked })} />
                <span className="toggle-slider" />
              </label>
            </div>

            <div className="agent-grid">
              <div className="field">
                <label>Провайдер</label>
                <select
                  value={agent.provider}
                  onChange={(e) => {
                    const nextProvider = e.target.value as any;
                    const prov = settings.providers.find((p) => p.id === nextProvider);
                    updateAgent(agent.role, { provider: nextProvider, model: prov?.models[0] || agent.model, modelStatus: 'unknown', modelStatusMessage: undefined, modelCheckedAt: undefined });
                  }}
                >
                  {settings.providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Модель</label>
                <select value={agent.model} onChange={(e) => updateAgent(agent.role, { model: e.target.value, modelStatus: 'unknown', modelStatusMessage: undefined, modelCheckedAt: undefined })}>
                  {provider.models.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                  {!provider.models.includes(agent.model) && <option value={agent.model}>{agent.model}</option>}
                </select>
              </div>
              <div className="field">
                <label>Температура ({agent.temperature})</label>
                <TemperatureField value={agent.temperature} onChange={(v) => updateAgent(agent.role, { temperature: v })} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
              <button className="btn" onClick={() => onAutoPickAgent(agent.role)} disabled={isPicking || anyPicking}>
                {isPicking ? '⏳ Проверяем модели...' : '🔎 Подобрать доступную модель'}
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
              <textarea value={agent.systemPrompt} onChange={(e) => updateAgent(agent.role, { systemPrompt: e.target.value })} />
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
