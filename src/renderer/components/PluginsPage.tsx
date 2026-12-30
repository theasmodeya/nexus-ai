import React, { useMemo, useState } from 'react';
import { Check, Compass, Dices, Download, Loader2, Package, RefreshCw, Search, X } from 'lucide-react';
import { DiscoveredPlugin, PluginDef } from '../types';
import { manifestToPluginDef } from '../lib/plugins';
import {
  BUNDLED_CATALOG,
  CatalogEntry,
  catalogCategories,
  filterCatalogEntries,
  isCatalogInstallable,
  mergeCatalogEntries,
  sanitizeCatalogEntry,
} from '../lib/pluginCatalog';

const CATALOG_INDEX_URL_KEY = 'nexus-catalog-index-url-v1';
const CATALOG_REMOTE_KEY = 'nexus-catalog-remote-v1';

function loadStoredRemoteCatalog(): CatalogEntry[] {
  try {
    const raw = localStorage.getItem(CATALOG_REMOTE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((e) => sanitizeCatalogEntry(e)).filter((e): e is CatalogEntry => !!e);
  } catch {
    return [];
  }
}

export default function PluginsPage(props: {
  plugins: PluginDef[];
  onToggle: (id: string) => void;
  onInstallPlugins: (defs: PluginDef[]) => void;
  onRefreshInstalled: () => Promise<void> | void;
  onRemovePlugin: (id: string) => Promise<string | null>;
  onUpdatePlugin: (plugin: PluginDef) => Promise<string | null>;
}) {
  const { plugins, onToggle, onInstallPlugins, onRefreshInstalled, onRemovePlugin, onUpdatePlugin } = props;
  const hasDesktop = !!window.nexus?.plugins;

  const [discovered, setDiscovered] = useState<DiscoveredPlugin[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [tab, setTab] = useState<'installed' | 'catalog'>('installed');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogCategory, setCatalogCategory] = useState('');
  const [catalogBusyId, setCatalogBusyId] = useState<string | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [indexUrl, setIndexUrl] = useState(() => {
    try { return localStorage.getItem(CATALOG_INDEX_URL_KEY) || ''; } catch { return ''; }
  });
  const [remoteCatalog, setRemoteCatalog] = useState<CatalogEntry[]>(() => loadStoredRemoteCatalog());

  const mergedCatalog = useMemo(() => mergeCatalogEntries(BUNDLED_CATALOG, remoteCatalog), [remoteCatalog]);
  const catalogCats = useMemo(() => catalogCategories(mergedCatalog), [mergedCatalog]);
  const filteredCatalog = useMemo(
    () => filterCatalogEntries(mergedCatalog, catalogQuery, catalogCategory),
    [mergedCatalog, catalogQuery, catalogCategory],
  );

  async function installCatalogEntry(entry: CatalogEntry, replace = false) {
    if (!window.nexus?.plugins) {
      setMessage({ ok: false, text: 'Установка из каталога доступна только в desktop-версии Onix.' });
      return;
    }
    const methodMissing = entry.bundledExample
      ? typeof window.nexus.plugins.installBundledExample !== 'function'
      : typeof window.nexus.plugins.installFromManifestUrl !== 'function';
    if (methodMissing) {
      setMessage({ ok: false, text: 'Кнопка каталога не работает в запущенной версии: main-процесс ещё старый (renderer обновился по HMR, а Electron не перезапустился). Полностью перезапусти Onix (dev: остановка и снова npm run dev) и попробуй ещё раз.' });
      return;
    }
    if (!isCatalogInstallable(entry)) return;
    setCatalogBusyId(entry.id);
    setMessage(null);
    try {
      const res = entry.bundledExample
        ? await window.nexus.plugins.installBundledExample(entry.bundledExample, replace)
        : entry.manifestUrl
          ? await window.nexus.plugins.installFromManifestUrl(entry.manifestUrl, entry.id, replace)
          : { ok: false, error: 'У записи нет способа установки' };
      if (res.ok) {
        await onRefreshInstalled();
        setMessage({ ok: true, text: `Плагин «${entry.name}» ${replace ? 'обновлён' : 'установлен'} из каталога.` });
      } else {
        setMessage({ ok: false, text: `Каталог · ${entry.name}: ${res.error || 'неизвестная ошибка'}` });
      }
    } catch (e: any) {
      setMessage({ ok: false, text: `Каталог · ${entry.name}: ${e?.message || e}` });
    } finally {
      setCatalogBusyId(null);
    }
  }

  async function loadRemoteCatalogIndex() {
    const url = indexUrl.trim();
    if (!url) return;
    if (!window.nexus?.plugins?.fetchCatalogIndex) {
      setMessage({ ok: false, text: window.nexus?.plugins
        ? 'Загрузка индекса не работает в запущенной версии: main-процесс ещё старый. Полностью перезапусти Onix (dev: npm run dev) и попробуй ещё раз.'
        : 'Загрузка индекса каталога доступна только в desktop-версии Onix.' });
      return;
    }
    setCatalogLoading(true);
    setMessage(null);
    try {
      const res = await window.nexus.plugins.fetchCatalogIndex(url);
      if (!res.ok) {
        setMessage({ ok: false, text: `Индекс каталога: ${res.error || 'неизвестная ошибка'}` });
        return;
      }
      const rawEntries = res.entries || [];
      const clean = rawEntries.map((e) => sanitizeCatalogEntry(e)).filter((e): e is CatalogEntry => !!e);
      setRemoteCatalog(clean);
      try {
        localStorage.setItem(CATALOG_INDEX_URL_KEY, url);
        localStorage.setItem(CATALOG_REMOTE_KEY, JSON.stringify(clean));
      } catch {}
      setMessage({
        ok: true,
        text: `Индекс каталога загружен: ${clean.length} записей${rawEntries.length !== clean.length ? ` (отброшено невалидных: ${rawEntries.length - clean.length})` : ''}. Они перекрывают встроенные записи с теми же id.`,
      });
    } catch (e: any) {
      setMessage({ ok: false, text: `Индекс каталога: ${e?.message || e}` });
    } finally {
      setCatalogLoading(false);
    }
  }

  function openCatalogSource(url: string) {
    if (window.nexus?.plugins?.openExternal) {
      void window.nexus.plugins.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  const installedIds = useMemo(() => new Set(plugins.map((p) => p.id)), [plugins]);

  function isInstalledItem(item: DiscoveredPlugin): boolean {
    const id = (item.manifest as any)?.id;
    return typeof id === 'string' && installedIds.has(id.trim());
  }

  function isInstallable(item: DiscoveredPlugin): boolean {
    return !isInstalledItem(item) && !!item.manifest && typeof (item.manifest as any).id === 'string' && !item.error;
  }

  const installable = (discovered || []).filter((d) => isInstallable(d));

  async function runDiscover(roots?: string[]) {
    if (!window.nexus?.plugins) {
      setMessage({ ok: false, text: 'Поиск плагинов на компьютере доступен только в desktop-версии Onix.' });
      return;
    }
    setBusy('discover');
    setMessage(null);
    try {
      const results = await window.nexus.plugins.discover(roots);
      setDiscovered(results);
      const preselect = new Set(results.filter((r) => isInstallable(r)).map((r) => r.path));
      setSelected(preselect);
      const notInstalled = results.filter((r) => !isInstalledItem(r)).length;
      setMessage({
        ok: true,
        text: `Найдено плагинов: ${results.length}, из них не установлено: ${notInstalled}. Отметь нужные и нажми «Установить выбранные».`,
      });
    } catch (e: any) {
      setMessage({ ok: false, text: `Ошибка поиска: ${e?.message || e}` });
    } finally {
      setBusy(null);
    }
  }

  async function runBrowse() {
    if (!window.nexus?.plugins) return;
    setBusy('browse');
    try {
      const picked = await window.nexus.plugins.pickFolder();
      if (picked) await runDiscover([picked]);
    } catch (e: any) {
      setMessage({ ok: false, text: `Ошибка выбора папки: ${e?.message || e}` });
    } finally {
      setBusy(null);
    }
  }

  async function runInstallSelected() {
    if (!window.nexus?.plugins || !selected.size) return;
    setBusy('install');
    const installedDefs: PluginDef[] = [];
    const errors: string[] = [];
    for (const srcPath of selected) {
      try {
        const res = await window.nexus.plugins.install(srcPath);
        if (res.ok && res.manifest) {
          installedDefs.push({ ...manifestToPluginDef({ path: res.path || srcPath, manifest: res.manifest }, { source: 'user' }), sourcePath: srcPath });
        } else {
          errors.push(`${srcPath}: ${res.error || 'неизвестная ошибка'}`);
        }
      } catch (e: any) {
        errors.push(`${srcPath}: ${e?.message || e}`);
      }
    }
    if (installedDefs.length) onInstallPlugins(installedDefs);
    setBusy(null);
    setMessage({
      ok: errors.length === 0,
      text:
        `Установлено плагинов: ${installedDefs.length}` +
        (errors.length ? ` · Ошибки:\n${errors.join('\n')}` : ''),
    });
    if (installedDefs.length) {
      try { await onRefreshInstalled(); } catch {}
    }
  }

  function toggleSelected(path: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  const builtinPlugins = plugins.filter((p) => p.builtin);
  const userPlugins = plugins.filter((p) => !p.builtin);

  function renderPluginCard(p: PluginDef) {
    return (
      <div className="plugin-card" key={p.id}>
        <div className="plugin-info">
          <div className="plugin-name">
            {p.name}
            {p.builtin ? <span className="plugin-tag">встроенный</span> : <span className="plugin-tag">пользовательский</span>}
            {p.format === 'opencode-js' && <span className="plugin-tag">OpenCode JS</span>}
            {p.version && <span className="plugin-tag">v{p.version}</span>}
            {p.author && <span className="plugin-tag">{p.author}</span>}
          </div>
          <div className="plugin-desc">{p.description}</div>
          {(p.permissions?.length || p.contributes?.hooks?.length || p.path) && (
            <div className="small-muted" style={{ marginTop: 6 }}>
              {p.permissions?.length ? `Разрешения: ${p.permissions.join(', ')} · ` : ''}
              {p.contributes?.hooks?.length ? `Хуки: ${p.contributes.hooks.join(', ')} · ` : ''}
              {p.contributes?.commands?.length ? `Команды: ${p.contributes.commands.length} · ` : ''}
              {p.contributes?.templates?.length ? `Шаблоны: ${p.contributes.templates.length} · ` : ''}
              {p.contributes?.tools?.length ? `Инструменты: ${p.contributes.tools.join(', ')} · ` : ''}
              {p.path || ''}
            </div>
          )}
          {p.error && <div className="small-muted" style={{ color: '#f2a0a0' }}>Ошибка: {p.error}</div>}
          {!p.builtin && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                className="btn ghost"
                style={{ padding: '4px 10px', fontSize: 11 }}
                title={p.sourcePath ? `Перекопировать из ${p.sourcePath}` : 'Обновить из каталога, если плагин оттуда; иначе подскажем, что делать'}
                onClick={async () => {
                  const catalogEntry = mergedCatalog.find((e) => e.id === p.id && isCatalogInstallable(e));
                  if (catalogEntry) {
                    await installCatalogEntry(catalogEntry, true);
                    return;
                  }
                  const err = await onUpdatePlugin(p);
                  setMessage(err ? { ok: false, text: `Обновление ${p.name}: ${err}` } : { ok: true, text: `Плагин ${p.name} обновлён из исходной папки.` });
                }}
              >
                Обновить
              </button>
              <button
                className="btn ghost"
                style={{ padding: '4px 10px', fontSize: 11, color: '#f2a0a0' }}
                onClick={async () => {
                  if (!window.confirm(`Удалить плагин "${p.name}"? Файлы плагина будут удалены из папки программы.`)) return;
                  const err = await onRemovePlugin(p.id);
                  setMessage(err ? { ok: false, text: `Удаление ${p.name}: ${err}` } : { ok: true, text: `Плагин ${p.name} удалён.` });
                }}
              >
                Удалить
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className={`toggle-btn ${p.enabled ? 'on' : ''}`}
          title={p.enabled ? 'Выключить' : 'Включить'}
          aria-checked={p.enabled}
          role="switch"
          disabled={!!p.error}
          onClick={() => onToggle(p.id)}
        >
          <span className="toggle-knob" />
        </button>
      </div>
    );
  }

  return (
    <div className="panel-page">
      <h2>Плагины</h2>
      <p className="panel-desc">
        Плагины — это папки с файлом <code style={{ color: '#b8c3dd' }}>plugin.json</code> (без исполняемого кода): они добавляют команды-примеры,
        шаблоны и подключаются к хукам конвейера. Нажми «Найти плагины на компьютере» — программа сама найдёт на диске плагины,
        которых ещё нет в Onix, и предложит установить выбранные. Во вкладке «Каталог» — готовые паки в один клик и идеи с GitHub.
      </p>

      <div className="plugins-tabs" role="tablist" aria-label="Разделы плагинов">
        <button className={`chip ${tab === 'installed' ? 'active' : ''}`} onClick={() => setTab('installed')} role="tab" aria-selected={tab === 'installed'}>
          <Package size={14} style={{ verticalAlign: -2, marginRight: 5 }} />Установленные
        </button>
        <button className={`chip ${tab === 'catalog' ? 'active' : ''}`} onClick={() => setTab('catalog')} role="tab" aria-selected={tab === 'catalog'}>
          <Compass size={14} style={{ verticalAlign: -2, marginRight: 5 }} />Каталог
        </button>
      </div>

      {tab === 'catalog' ? (
        <>
          <div className="settings-section">
            <h3>Каталог плагинов</h3>
            <div className="provider-card">
              <div className="small-muted" style={{ marginTop: 0, lineHeight: 1.7 }}>
                Записи с кнопкой «Установить» ставятся в один клик: встроенные паки берутся из приложения, остальные скачивают
                <code> plugin.json</code> по HTTPS и проходят проверку (id, размер, валидный JSON) в main-процессе.
                Записи без кнопки — идеи с GitHub (обычно плагины OpenCode на JS): напрямую они не ставятся, но их можно адаптировать.
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
                <input
                  className="input"
                  style={{ flex: '1 1 240px', minWidth: 200 }}
                  placeholder="Поиск по каталогу: ревью, кратко, handoff…"
                  value={catalogQuery}
                  onChange={(e) => setCatalogQuery(e.target.value)}
                />
                <select className="model-select" value={catalogCategory} onChange={(e) => setCatalogCategory(e.target.value)} title="Категория">
                  <option value="">Все категории</option>
                  {catalogCats.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
                <input
                  className="input"
                  style={{ flex: '1 1 320px', minWidth: 220, fontSize: 12, fontFamily: 'Consolas, monospace' }}
                  placeholder="HTTPS-ссылка на внешний индекс каталога (JSON-массив записей)…"
                  value={indexUrl}
                  onChange={(e) => setIndexUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void loadRemoteCatalogIndex(); }}
                />
                <button className="btn ghost" style={{ padding: '6px 12px', fontSize: 12 }} disabled={!indexUrl.trim() || catalogLoading || !hasDesktop} onClick={() => void loadRemoteCatalogIndex()} title="Скачать индекс каталога по ссылке; записи перекрывают встроенные с тем же id">
                  {catalogLoading ? <><Loader2 size={13} className="lucide-spin" style={{ verticalAlign: -2, marginRight: 4 }} />Загружаем…</> : <><RefreshCw size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Загрузить индекс</>}
                </button>
                {remoteCatalog.length > 0 && (
                  <>
                    <span className="small-muted" style={{ marginTop: 0 }}>Внешних записей: {remoteCatalog.length}</span>
                    <button
                      className="btn ghost"
                      style={{ padding: '6px 12px', fontSize: 12, color: '#f2a0a0' }}
                      title="Убрать внешний индекс: каталог снова покажет только встроенные записи"
                      onClick={() => {
                        setRemoteCatalog([]);
                        setIndexUrl('');
                        try {
                          localStorage.removeItem(CATALOG_INDEX_URL_KEY);
                          localStorage.removeItem(CATALOG_REMOTE_KEY);
                        } catch {}
                        setMessage({ ok: true, text: 'Внешний индекс каталога сброшен — снова видны только встроенные записи.' });
                      }}
                    >
                      <X size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Сбросить индекс
                    </button>
                  </>
                )}
              </div>
              {message && tab === 'catalog' && (
                <div className="small-muted" style={{ marginTop: 10, whiteSpace: 'pre-wrap', color: message.ok ? '#7ee2b2' : '#f2a0a0' }}>
                  {message.text}
                </div>
              )}
              {!hasDesktop && (
                <div className="small-muted" style={{ color: '#e8c86a', marginTop: 10 }}>
                  Каталог можно смотреть и в браузере, но установка доступна только в desktop-версии (Electron).
                </div>
              )}
            </div>
          </div>

          <div className="settings-section">
            {filteredCatalog.length === 0 ? (
              <div className="provider-card small-muted" style={{ marginTop: 0 }}>
                Ничего не найдено по запросу{catalogCategory ? ` в категории «${catalogCategory}»` : ''}. Попробуй другой запрос или загрузи внешний индекс выше.
              </div>
            ) : (
              <div className="catalog-grid">
                {filteredCatalog.map((entry) => {
                  const installedPlugin = plugins.find((p) => p.id === entry.id);
                  const installed = !!installedPlugin && !installedPlugin.builtin;
                  const installable = isCatalogInstallable(entry);
                  const busied = catalogBusyId === entry.id;
                  const updateAvailable = !!(installed && entry.version && installedPlugin?.version && entry.version !== installedPlugin.version);
                  return (
                    <div className="plugin-card catalog-card" key={entry.id} style={{ opacity: installed ? 0.85 : 1 }}>
                      <div className="plugin-info">
                        <div className="plugin-name">
                          {entry.name}
                          {entry.fun && <span className="plugin-tag" title="Прикольное"><Dices size={11} style={{ verticalAlign: -1, marginRight: 3 }} />фан</span>}
                        </div>
                        <div className="plugin-desc">{entry.description}</div>
                        <div className="plugin-name" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                          <span className="plugin-tag">{entry.category}</span>
                          {entry.version && <span className="plugin-tag">v{entry.version}</span>}
                          {entry.author && <span className="plugin-tag">{entry.author}</span>}
                          {(entry.tags || []).map((t) => (
                            <span className="plugin-tag" key={t}>#{t}</span>
                          ))}
                          {entry.ideaFrom && <span className="plugin-tag" title="Идея взята из OpenCode-плагина">идея: {entry.ideaFrom}</span>}
                          {installed && <span className="plugin-tag" style={{ color: '#7ee2b2' }}><Check size={11} style={{ verticalAlign: -1, marginRight: 3 }} />установлен</span>}
                          {!installable && !installed && <span className="plugin-tag" style={{ color: '#e8c86a' }}>нужна адаптация</span>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        {installed ? (
                          updateAvailable ? (
                            <button className="btn primary" style={{ padding: '6px 12px', fontSize: 12 }} disabled={!hasDesktop || busied} onClick={() => void installCatalogEntry(entry, true)} title={`Обновить с v${installedPlugin?.version} до v${entry.version}`}>
                              {busied ? <><Loader2 size={13} className="lucide-spin" style={{ verticalAlign: -2, marginRight: 4 }} />Обновляем…</> : `Обновить до v${entry.version}`}
                            </button>
                          ) : (
                            <span className="small-muted" style={{ marginTop: 0 }}>уже в Onix</span>
                          )
                        ) : installable ? (
                          <button className="btn primary" style={{ padding: '6px 12px', fontSize: 12 }} disabled={!hasDesktop || busied} onClick={() => void installCatalogEntry(entry)} title={entry.bundledExample ? 'Установить встроенный пак из приложения' : 'Скачать plugin.json по HTTPS и установить'}>
                            {busied ? <><Loader2 size={13} className="lucide-spin" style={{ verticalAlign: -2, marginRight: 4 }} />Устанавливаем…</> : <><Download size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Установить</>}
                          </button>
                        ) : (
                          <button className="btn ghost" style={{ padding: '6px 12px', fontSize: 12 }} disabled title="Это плагин OpenCode на JS — напрямую не ставится, его идею можно адаптировать под plugin.json">
                            Нужна адаптация
                          </button>
                        )}
                        {entry.sourceUrl && (
                          <button className="btn ghost" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => openCatalogSource(entry.sourceUrl!)} title={entry.sourceUrl}>
                            GitHub ↗
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <span className="small-muted">Показано: {filteredCatalog.length} из {mergedCatalog.length}</span>
          </div>
        </>
      ) : (
        <>

      <div className="settings-section">
        <h3>Установить с компьютера</h3>
        <div className="provider-card">
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn primary" onClick={() => runDiscover()} disabled={!hasDesktop || busy === 'discover'}>
              {busy === 'discover' ? 'Ищем на компьютере...' : <><Search size={14} style={{ verticalAlign: -2, marginRight: 5 }} />Найти плагины на компьютере</>}
            </button>
            <button className="btn" onClick={runBrowse} disabled={!hasDesktop || busy === 'browse'}>
              {busy === 'browse' ? 'Выбираем...' : 'Обзор папки…'}
            </button>
            <button className="btn ghost" onClick={() => window.nexus?.plugins?.openUserFolder()} disabled={!hasDesktop}>
              Открыть папку плагинов программы
            </button>
            <button className="btn ghost" onClick={() => onRefreshInstalled()} disabled={!hasDesktop}>
              Обновить список установленных
            </button>
          </div>
          {!hasDesktop && (
            <div className="small-muted" style={{ color: '#e8c86a', marginTop: 10 }}>
              Поиск и установка плагинов с компьютера доступны в desktop-версии (Electron). В браузере видны только встроенные плагины.
            </div>
          )}
          <div className="small-muted" style={{ marginTop: 10 }}>
            Ищем в: папке проекта (<code>plugins/</code>, <code>plugins-examples/</code>), Документах, на рабочем столе и в Загрузках (глубина до 3 папок).
            Уже установленные плагины в список для установки не попадут.
          </div>
          {message && (
            <div className="small-muted" style={{ marginTop: 10, whiteSpace: 'pre-wrap', color: message.ok ? '#7ee2b2' : '#f2a0a0' }}>
              {message.text}
            </div>
          )}

          {discovered && (
            <div style={{ marginTop: 16 }}>
              {discovered.length === 0 ? (
                <div className="small-muted">Ничего не найдено. Положи папку с <code>plugin.json</code> в Документы или нажми «Обзор папки…» и выбери папку вручную.</div>
              ) : (
                <>
                  {discovered.map((item) => {
                    const installed = isInstalledItem(item);
                    const installableItem = isInstallable(item);
                    const m: any = item.manifest || {};
                    const title = typeof m.name === 'string' && m.name ? m.name : item.path.split(/[\\/]/).filter(Boolean).pop() || item.path;
                    return (
                      <div className="plugin-card" key={item.path} style={{ opacity: installed ? 0.65 : 1 }}>
                        <label className="toggle" title={installed ? 'Уже установлен' : installableItem ? 'Выбрать для установки' : 'Нельзя установить'}>
                          <input
                            type="checkbox"
                            checked={selected.has(item.path)}
                            disabled={!installableItem || busy === 'install'}
                            onChange={() => toggleSelected(item.path)}
                          />
                          <span className="toggle-slider" />
                        </label>
                        <div className="plugin-info">
                          <div className="plugin-name">
                            {title}
                            {typeof m.version === 'string' && <span className="plugin-tag">v{m.version}</span>}
                            {typeof m.id === 'string' && <span className="plugin-tag">{m.id}</span>}
                            {installed && <span className="plugin-tag" style={{ color: '#7ee2b2' }}>уже установлен</span>}
                            {!installed && item.error && <span className="plugin-tag" style={{ color: '#f2a0a0' }}>ошибка манифеста</span>}
                          </div>
                          <div className="plugin-desc">{typeof m.description === 'string' ? m.description : ''}</div>
                          <div className="small-muted" style={{ marginTop: 4 }}>{item.path}</div>
                          {item.error && <div className="small-muted" style={{ color: '#f2a0a0' }}>{item.error}</div>}
                          {!installed && !item.error && Array.isArray(m.permissions) && m.permissions.length > 0 && (
                            <div className="small-muted">Разрешения: {m.permissions.join(', ')}</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
                    <button className="btn primary" onClick={runInstallSelected} disabled={!installable.length || !selected.size || busy === 'install'}>
                      {busy === 'install' ? 'Устанавливаем...' : `Установить выбранные (${selected.size})`}
                    </button>
                    <button className="btn ghost" onClick={() => setSelected(new Set(installable.map((i) => i.path)))} disabled={!installable.length}>
                      Выбрать все неустановленные
                    </button>
                    <span className="small-muted" style={{ marginTop: 0 }}>Неустановленных доступно: {installable.length}</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="settings-section">
        <h3>Встроенные плагины</h3>
        {builtinPlugins.map(renderPluginCard)}
      </div>

      <div className="settings-section">
        <h3>Пользовательские плагины</h3>
        {userPlugins.length === 0 ? (
          <div className="provider-card" style={{ color: '#cfd6e5', lineHeight: 1.7 }}>
            Пока не установлено ни одного пользовательского плагина. Нажми «Найти плагины на компьютере» выше — программа предложит те, что уже лежат на диске.
            <div className="small-muted" style={{ marginTop: 8 }}>
              В папке проекта лежат примеры: <code>plugins-examples/calculator-templates</code> и <code>plugins-examples/hello-commands</code> — они найдутся при поиске.
            </div>
          </div>
        ) : (
          userPlugins.map(renderPluginCard)
        )}
      </div>

        </>
      )}

      <div className="provider-card" style={{ color: '#cfd6e5', lineHeight: 1.7 }}>
        <b>Как устроен плагин:</b>
        <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          <li><b>plugin.json</b> — манифест: id, имя, версия, описание, разрешения и что плагин добавляет (команды, шаблоны, хуки).</li>
          <li><b>Команды</b> появляются как быстрые примеры задач на пустом экране агента или чата, в зависимости от <code>target</code>.</li>
          <li><b>Хуки:</b> <code>onBeforeWriteFile</code> — форматирование финального кода; <code>onExport</code> — кнопка скачивания файла; <code>onTaskTemplates</code> — примеры задач.</li>
          <li><b>OpenCode-стиль JS-плагины</b> тоже поддерживаются: папка с <code>index.js</code> (или одиночный <code>.js</code>-файл) в папке плагинов или установленный через каталог/выбор папки. Формат как в OpenCode v1: <code>{'export default async () => ({ command: {...}, "chat.message": async (input, output) => {...} })'}</code>. Команды таких плагинов доступны через slash-меню: введи <code>/</code> в начале поля чата или агента.</li>
        </ul>
      </div>
    </div>
  );
}
