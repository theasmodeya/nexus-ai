import React, { useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { PhoneStatus } from '../types';

const INTERVAL_OPTIONS: { hours: number; label: string }[] = [
  { hours: 0, label: 'Никогда не обновлять' },
  { hours: 2, label: 'Каждые 2 часа' },
  { hours: 6, label: 'Каждые 6 часов' },
  { hours: 12, label: 'Каждые 12 часов' },
  { hours: 24, label: 'Каждые 24 часа' },
  { hours: 32, label: 'Каждые 32 часа' },
  { hours: 48, label: 'Каждые 48 часов' },
  { hours: 72, label: 'Каждые 72 часа' },
];

function formatCountdown(expiresAt: number | null, now: number): string {
  if (!expiresAt) return 'код не обновляется автоматически';
  const ms = Math.max(0, expiresAt - now);
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h >= 24) return `код обновится через ${Math.floor(h / 24)} дн. ${h % 24} ч`;
  return `код обновится через ${h} ч ${String(m).padStart(2, '0')} мин ${String(s).padStart(2, '0')} сек`;
}

function formatWhen(ts: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function PhonePage() {
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const hasDesktop = !!window.nexus?.phone;

  async function refresh() {
    try {
      const st = await window.nexus?.phone?.getStatus();
      if (st) setStatus(st);
    } catch {}
  }

  useEffect(() => {
    void refresh();
    const t = setInterval(() => { void refresh(); }, 3000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(t); clearInterval(clock); };
  }, []);

  const primaryUrl = status?.addresses?.[0]?.url || '';
  const qrText = primaryUrl && status?.code ? `${primaryUrl}/?code=${status.code}` : '';

  useEffect(() => {
    if (!qrText) { setQrDataUrl(''); return; }
    let cancelled = false;
    QRCode.toDataURL(qrText, { width: 240, margin: 1 }).then((url) => { if (!cancelled) setQrDataUrl(url); }).catch(() => {});
    return () => { cancelled = true; };
  }, [qrText]);

  async function act(fn: () => Promise<PhoneStatus | undefined>) {
    setBusy(true);
    try {
      const st = await fn();
      if (st) setStatus(st);
      await refresh();
    } catch {} finally { setBusy(false); }
  }

  if (!hasDesktop) {
    return (
      <div className="panel-page">
        <h2><Smartphone size={20} style={{ verticalAlign: -3, marginRight: 7 }} />Телефон</h2>
        <p className="panel-desc">Подключение телефона доступно в приложения Onix на компьютере.</p>
      </div>
    );
  }

  const code = (status?.code || '—————').padEnd(5, '—');

  return (
    <div className="panel-page">
      <h2><Smartphone size={20} style={{ verticalAlign: -3, marginRight: 7 }} />Телефон</h2>
      <p className="panel-desc">
        Компьютер — хозяин: здесь живут код подключения и список телефонов (сессии устройств, как в Telegram).
        На телефоне введи код пятью квадратиками или наведи камеру на QR — и чаты появятся на телефоне.
        Вкладка видна только пока включён плагин «Телефон»: выключил плагин — телефоны отключены.
      </p>

      {!status?.running ? (
        <div className="settings-section">
          <h3>Сервер не запущен</h3>
          <div className="provider-card">
            <div className="small-muted" style={{ marginTop: 0, lineHeight: 1.7 }}>
              Включите плагин «Телефон» на странице «Плагины» — тогда здесь появятся код подключения и список устройств.
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="settings-section">
            <h3>Код подключения</h3>
            <div className="provider-card phone-connect-card">
              <div>
                <div className="phone-code-boxes" aria-label="Код подключения">
                  {code.slice(0, 5).split('').map((ch) => (
                    <span key={`code-box-${ch}`} className="phone-code-box">{ch}</span>
                  ))}
                </div>
                <div className="small-muted">{formatCountdown(status?.codeExpiresAt ?? null, now)}</div>
                <label className="phone-interval-label">
                  Обновлять код:
                  <select
                    className="model-select"
                    value={status?.intervalHours ?? 0}
                    disabled={busy}
                    onChange={(e) => { void act(async () => window.nexus!.phone!.setInterval(Number(e.target.value))); }}
                  >
                    {INTERVAL_OPTIONS.map((o) => (
                      <option key={o.hours} value={o.hours}>{o.label}</option>
                    ))}
                  </select>
                </label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                  <button className="btn ghost" disabled={busy} onClick={() => { void act(async () => window.nexus!.phone!.rotateCode()); }}>
                    Обновить код сейчас
                  </button>
                </div>
                <div className="small-muted" style={{ marginTop: 12, lineHeight: 1.7 }}>
                  Обновление кода не отключает уже подключённые телефоны — код нужен только для новых.
                  Подключённые телефоны живут в списке «Устройства» ниже (как активные сессии в Telegram).
                </div>
              </div>
              {qrDataUrl && (
                <div className="phone-qr-wrap">
                  <img className="phone-qr" src={qrDataUrl} alt="QR-код для подключения телефона" />
                  <div className="small-muted">Наведи камеру телефона на QR — код заполнится сам</div>
                </div>
              )}
            </div>
          </div>

          <div className="settings-section">
            <h3>Адрес для телефона</h3>
            <div className="provider-card">
              <div className="small-muted" style={{ marginTop: 0, lineHeight: 1.8 }}>
                Телефон и компьютер должны быть в одной сети (домашний Wi-Fi). Открой этот адрес на телефоне:
              </div>
              {(status?.addresses || []).map((a) => (
                <div key={a.url} className="phone-address-row">
                  <code>{a.url}/?code={status?.code}</code>
                  <span className="small-muted">{a.label}</span>
                </div>
              ))}
              <div className="small-muted" style={{ marginTop: 10, lineHeight: 1.7 }}>
                Доступ «где угодно» (не только дома): поставь на компьютер и телефон бесплатный{' '}
                <button
                  className="btn ghost"
                  style={{ padding: '1px 7px', fontSize: 12 }}
                  onClick={() => { void window.nexus?.plugins?.openExternal('https://tailscale.com/download'); }}
                >
                  Tailscale
                </button>{' '}
                — тогда адрес из списка Tailscale будет работать из любой сети. Свой сервер-релей — следующим этапом.
              </div>
            </div>
          </div>

          <div className="settings-section">
            <h3>Устройства</h3>
            <div className="provider-card">
              {(status?.devices || []).length === 0 ? (
                <div className="small-muted" style={{ marginTop: 0 }}>Телефонов пока нет. Подключи первый — кодом выше или по QR.</div>
              ) : (
                <>
                  {(status?.devices || []).map((d) => (
                    <div key={d.id} className="phone-device-row">
                      <div className="phone-device-main">
                        <b>{d.name || 'Телефон'}</b>
                        <span className="small-muted">
                          {d.platform ? `${d.platform} · ` : ''}подключён {formatWhen(d.createdAt)} · последний раз {formatWhen(d.lastSeenAt)}
                        </span>
                      </div>
                      <button
                        className="btn ghost"
                        disabled={busy}
                        onClick={() => { void act(async () => window.nexus!.phone!.revokeDevice(d.id)); }}
                        title="Завершить эту сессию телефона"
                      >
                        Завершить
                      </button>
                    </div>
                  ))}
                  <button
                    className="btn ghost"
                    disabled={busy}
                    style={{ marginTop: 10 }}
                    onClick={() => { void act(async () => window.nexus!.phone!.revokeAll()); }}
                  >
                    Завершить все сессии
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
