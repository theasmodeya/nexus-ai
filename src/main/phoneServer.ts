import http from 'http';
import dgram from 'dgram';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { PhoneStatus } from '../renderer/types';
import { providerHasKey, sendChat } from '../renderer/lib/providers';
import { normalizeReasoningEffort } from '../renderer/lib/reasoning';
import {
  codeExpiresAt,
  generatePairCode,
  hashToken,
  isCodeExpired,
  newDeviceToken,
  newId,
  normalizeIntervalHours,
  normalizePairCode,
} from './phonePairing';
import { PHONE_WEB_HTML } from './phoneWeb';

export const PHONE_PORT = 47831;
/** UDP-порт авто-поиска компьютера телефоном (ответ — его локальный адрес). */
export const PHONE_DISCOVERY_PORT = 47832;

export interface PhoneServerDeps {
  userDataDir: string;
  /** Текущее состояние приложения ({settings, sessions, ...}) из главного стора. */
  getState: () => any;
  setState: (state: any) => void;
  /** Сообщить окну на компьютере, что состояние изменилось (перечитать стор). */
  broadcastChanged: () => void;
}

interface PhoneDevice {
  id: string;
  name: string;
  platform: string;
  tokenHash: string;
  createdAt: number;
  lastSeenAt: number;
  /** Токен действителен 30 дней (аудит: без TTL токены оставались вечно). */
  expiresAt: number;
}

interface PhoneFileState {
  enabled: boolean;
  intervalHours: number;
  code: string;
  codeExpiresAt: number | null;
  devices: PhoneDevice[];
}

let deps: PhoneServerDeps | null = null;
let fileState: PhoneFileState = { enabled: false, intervalHours: 0, code: '', codeExpiresAt: null, devices: [] };
let server: http.Server | null = null;
let discoverySocket: dgram.Socket | null = null;
let rotationTimer: NodeJS.Timeout | null = null;
let stateLoaded = false;
const sseSubscribers = new Set<http.ServerResponse>();
const pairAttempts = new Map<string, { fails: number; lockedUntil: number }>();

function statePath(): string {
  return path.join(deps!.userDataDir, 'phone-state.json');
}

function normalizeSavedDevices(value: unknown): PhoneDevice[] {
  if (!Array.isArray(value)) return [];
  const now = Date.now();
  const out: PhoneDevice[] = [];
  for (const item of value.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<PhoneDevice>;
    if (typeof raw.tokenHash !== 'string' || !/^[a-f0-9]{64}$/i.test(raw.tokenHash)) continue;
    const createdAt = Number.isFinite(raw.createdAt) && raw.createdAt! > 0 ? raw.createdAt! : now;
    const lastSeenAt = Number.isFinite(raw.lastSeenAt) && raw.lastSeenAt! > 0 ? raw.lastSeenAt! : createdAt;
    const expiresAt = Number.isFinite(raw.expiresAt) && raw.expiresAt! > 0
      ? raw.expiresAt!
      : createdAt + 30 * 24 * 60 * 60 * 1000;
    out.push({
      id: typeof raw.id === 'string' && raw.id.length <= 120 ? raw.id : newId('dev'),
      name: typeof raw.name === 'string' ? raw.name.slice(0, 60) : 'Телефон',
      platform: typeof raw.platform === 'string' ? raw.platform.slice(0, 60) : '',
      tokenHash: raw.tokenHash.toLowerCase(),
      createdAt,
      lastSeenAt,
      expiresAt,
    });
  }
  return out;
}

function loadFileState() {
  if (stateLoaded || !deps) return;
  stateLoaded = true;
  try {
    const p = statePath();
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
      fileState = {
        enabled: !!raw.enabled,
        intervalHours: normalizeIntervalHours(raw.intervalHours),
        code: typeof raw.code === 'string' ? raw.code : '',
        codeExpiresAt: typeof raw.codeExpiresAt === 'number' ? raw.codeExpiresAt : null,
        devices: normalizeSavedDevices(raw.devices),
      };
    }
  } catch {}
}

function saveFileState() {
  if (!deps) return;
  try {
    const dir = deps.userDataDir;
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.phone-state.tmp-${process.pid}`);
    fs.writeFileSync(tmp, JSON.stringify(fileState, null, 2), 'utf-8');
    fs.renameSync(tmp, statePath());
  } catch {}
}

function rotateCodeNow() {
  fileState.code = generatePairCode();
  fileState.codeExpiresAt = codeExpiresAt(Date.now(), fileState.intervalHours);
  saveFileState();
}

function ensureCurrentCode(): string {
  loadFileState();
  if (!fileState.code || isCodeExpired(fileState.codeExpiresAt)) rotateCodeNow();
  return fileState.code;
}

function publicStatus(): PhoneStatus {
  loadFileState();
  return {
    enabled: fileState.enabled,
    running: !!server,
    port: PHONE_PORT,
    code: fileState.enabled ? ensureCurrentCode() : '',
    codeExpiresAt: fileState.codeExpiresAt,
    intervalHours: fileState.intervalHours,
    addresses: lanAddresses(),
    devices: fileState.devices.map((d) => ({
      id: d.id,
      name: d.name || 'Телефон',
      platform: d.platform || '',
      createdAt: d.createdAt,
      lastSeenAt: d.lastSeenAt,
    })),
  };
}

function lanAddresses(): { label: string; url: string }[] {
  const out: { label: string; url: string }[] = [];
  try {
    const ifaces = os.networkInterfaces();
    for (const [name, list] of Object.entries(ifaces)) {
      for (const net of list || []) {
        if (net.family !== 'IPv4' || net.internal) continue;
        out.push({ label: name, url: `http://${net.address}:${PHONE_PORT}` });
      }
    }
  } catch {}
  if (!out.length) out.push({ label: 'localhost (тест)', url: `http://localhost:${PHONE_PORT}` });
  return out;
}

function notifySubscribers(payload: unknown) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  // Удаляем мёртвые соединения из сета, иначе утекают response-объекты при обрывах без 'close'
  for (const res of Array.from(sseSubscribers)) {
    try {
      if ((res as any).writableEnded || (res as any).destroyed) {
        sseSubscribers.delete(res);
        continue;
      }
      res.write(line);
    } catch {
      sseSubscribers.delete(res);
    }
  }
}

function changed() {
  notifySubscribers({ type: 'updated' });
  try { deps?.broadcastChanged(); } catch {}
}

function sendJson(res: http.ServerResponse, status: number, obj: unknown) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk: Buffer) => {
      if (tooBig) return; // после превышения лимита тело дальше не копим
      size += chunk.length;
      if (size > 2_000_000) {
        tooBig = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return resolve(null);
      const data = Buffer.concat(chunks).toString('utf-8');
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

export function isSameOrigin(req: Pick<http.IncomingMessage, 'headers'>, origin: string): boolean {
  // Телефон открывает страницу с LAN-адреса компьютера. Разрешаем только тот
  // же host:port, к которому пришёл запрос; произвольные Origin не принимаем.
  try {
    const u = new URL(origin);
    const requestHost = String(req.headers.host || '').toLowerCase();
    return u.protocol === 'http:' && !!requestHost && u.host.toLowerCase() === requestHost;
  } catch {}
  return false;
}

function bearerToken(req: http.IncomingMessage): string {
  const h = String(req.headers['authorization'] || '');
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

function deviceExpired(d: PhoneDevice): boolean {
  return typeof d.expiresAt === 'number' && Date.now() > d.expiresAt;
}

function authDevice(req: http.IncomingMessage): PhoneDevice | null {
  loadFileState();
  // Отключаем просроченные устройства.
  if (fileState.devices.some(deviceExpired)) {
    fileState.devices = fileState.devices.filter((d) => !deviceExpired(d));
    saveFileState();
  }
  const token = bearerToken(req);
  if (!token) return null;
  const hash = hashToken(token);
  const dev = fileState.devices.find((d) => d.tokenHash === hash) || null;
  if (dev && Date.now() - dev.lastSeenAt > 30_000) {
    dev.lastSeenAt = Date.now();
    saveFileState();
  }
  return dev;
}

function pairRateLocked(ip: string): boolean {
  const rec = pairAttempts.get(ip);
  return !!rec && Date.now() < rec.lockedUntil;
}

function pairFailed(ip: string) {
  const now = Date.now();
  for (const [key, value] of pairAttempts) {
    if (value.lockedUntil < now - 5 * 60_000) pairAttempts.delete(key);
  }
  if (pairAttempts.size >= 2048) {
    const first = pairAttempts.keys().next().value;
    if (typeof first === 'string') pairAttempts.delete(first);
  }
  const rec = pairAttempts.get(ip) || { fails: 0, lockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= 5) {
    rec.lockedUntil = now + 60_000;
    rec.fails = 0;
  }
  pairAttempts.set(ip, rec);
}

async function handlePair(req: http.IncomingMessage, res: http.ServerResponse) {
  loadFileState();
  if (!fileState.enabled) {
    sendJson(res, 403, { error: 'plugin_off', errorText: 'На компьютере выключен плагин «Телефон». Включите его во вкладке «Плагины».' });
    return;
  }
  const ip = String(req.socket.remoteAddress || 'unknown');
  if (pairRateLocked(ip)) {
    sendJson(res, 429, { error: 'rate_limited', errorText: 'Слишком много попыток. Подождите минуту и посмотрите код на компьютере ещё раз.' });
    return;
  }
  const body = await readBody(req);
  if (!body) { sendJson(res, 400, { error: 'bad_body', errorText: 'Плохой запрос.' }); return; }
  const entered = normalizePairCode(body.code);
  const current = ensureCurrentCode();
  if (entered.length !== 5 || entered !== current) {
    pairFailed(ip);
    sendJson(res, 401, { error: 'wrong_code', errorText: 'Неверный код. Посмотрите новый код на компьютере.' });
    return;
  }
  pairAttempts.delete(ip);
  const token = newDeviceToken();
  const device: PhoneDevice = {
    id: newId('dev'),
    name: String(body.deviceName || 'Телефон').slice(0, 60) || 'Телефон',
    platform: String(body.platform || '').slice(0, 60),
    tokenHash: hashToken(token),
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
    expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  fileState.devices.push(device);
  saveFileState();
  changed();
  sendJson(res, 200, { token, deviceId: device.id });
}

function stripAttachments(messages: any[]): any[] {
  return (messages || []).map((m) => ({ id: m.id, role: m.role, content: m.content || '', createdAt: m.createdAt, model: m.model }));
}

async function handleSendMessage(req: http.IncomingMessage, res: http.ServerResponse, chatId: string) {
  const body = await readBody(req);
  if (!body || typeof body.content !== 'string' || !body.content.trim()) {
    sendJson(res, 400, { error: 'empty', errorText: 'Пустое сообщение.' });
    return;
  }
  const state = deps!.getState();
  const settings = state?.settings || {};
  const sessions: any[] = Array.isArray(state?.sessions) ? state.sessions : [];
  const session = sessions.find((s) => s.id === chatId && s.mode === 'chat');
  if (!session) { sendJson(res, 404, { error: 'not_found', errorText: 'Чат не найден.' }); return; }
  const text = body.content.trim().slice(0, 20000);
  const userMsg = { id: newId('m'), role: 'user', content: text, createdAt: Date.now() };
  const asstId = newId('m');

  // Модель: из телефона, если пара провайдер+модель реально есть в настройках; иначе активная на компе.
  const providers: any[] = Array.isArray(settings.providers) ? settings.providers : [];
  let provider = providers.find((p) => p.id === settings.activeChatModel?.provider) || providers[0];
  let model = String(settings.activeChatModel?.model || provider?.models?.[0] || '');
  const wantProvider = providers.find((p) => p.id === String(body.provider || ''));
  const wantModel = String(body.model || '');
  if (wantProvider && wantModel && (wantProvider.models || []).includes(wantModel)) {
    provider = wantProvider;
    model = wantModel;
  }
  const effort = normalizeReasoningEffort(body.effort || settings.reasoningEffort);
  const history = [...stripAttachments(session.messages || []), userMsg];
  const asstPlaceholder = { id: asstId, role: 'assistant', content: '', createdAt: Date.now(), model: `${provider?.id}/${model}` };
  session.messages = [...(session.messages || []), userMsg, asstPlaceholder];
  if ((session.messages.length || 0) <= 2) session.title = text.slice(0, 40);
  session.updatedAt = Date.now();
  state.sessions = sessions;
  deps!.setState(state);
  changed();

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const sendEvent = (evt: unknown) => { try { res.write(`data: ${JSON.stringify(evt)}\n\n`); } catch {} };
  const abort = new AbortController();
  req.on('close', () => { try { abort.abort(); } catch {} });

  let acc = '';
  let errorText = '';
  try {
    if (!provider || !model) throw new Error('На компьютере не выбрана модель. Откройте Onix и выберите модель сверху.');
    if (!providerHasKey(provider)) {
      const demo = `Демо-ответ (на компьютере для ${provider.name} не задан API-ключ).\n\nТы написал: «${text}»\n\nЗадай ключ в Onix на компьютере (Настройки → API-ключи) — и ответы с телефона будут настоящими.`;
      for (const word of demo.split(/(?<=\s)/)) {
        if (abort.signal.aborted) break;
        acc += word;
        sendEvent({ type: 'token', delta: word });
        await new Promise((r) => setTimeout(r, 25));
      }
    } else {
      const finalText = await sendChat({
        provider,
        model,
        messages: history,
        temperature: 0.7,
        stream: true,
        reasoningEffort: effort,
        signal: abort.signal,
        onToken: (t) => { acc += t; sendEvent({ type: 'token', delta: t }); },
      });
      if (finalText && finalText.length > acc.length) acc = finalText;
    }
  } catch (err: any) {
    errorText = String(err?.message || err || 'Ошибка сети или провайдера.');
  }

  const finalContent = acc || (errorText ? `⚠ Не получилось ответить: ${errorText}` : '(пустой ответ)');
  const state2 = deps!.getState();
  const sessions2: any[] = Array.isArray(state2?.sessions) ? state2.sessions : [];
  const session2 = sessions2.find((s) => s.id === chatId);
  if (session2) {
    session2.messages = (session2.messages || []).map((m: any) => (m.id === asstId ? { ...m, content: finalContent } : m));
    session2.updatedAt = Date.now();
    state2.sessions = sessions2;
    deps!.setState(state2);
  }
  if (errorText && acc) sendEvent({ type: 'error', message: errorText });
  sendEvent({ type: 'done' });
  try { res.end(); } catch {}
  changed();
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  const method = req.method || 'GET';
  let url: URL;
  try { url = new URL(req.url || '/', 'http://localhost'); } catch { sendJson(res, 400, { error: 'bad_url' }); return; }
  const pathname = url.pathname;

  // CORS только для запросов со своего host:port. Это позволяет телефону
  // работать по LAN, но не открывает API для произвольных сайтов.
  const origin = req.headers.origin;
  if (origin && !isSameOrigin(req, origin)) {
    sendJson(res, 403, { error: 'forbidden_origin', errorText: 'Доступ запрещён: чужой origin.' });
    return;
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (method !== 'GET' || (pathname !== '/' && pathname !== '/index.html')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  }
  if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(PHONE_WEB_HTML);
    return;
  }
  if (pathname === '/api/health') { sendJson(res, 200, { ok: true, enabled: fileState.enabled }); return; }
  if (method === 'POST' && pathname === '/api/pair') { await handlePair(req, res); return; }

  const device = authDevice(req);
  if (!device) { sendJson(res, 401, { error: 'unauthorized', errorText: 'Телефон не подключён. Введите код с компьютера.' }); return; }

  if (method === 'GET' && pathname === '/api/me') {
    sendJson(res, 200, { id: device.id, name: device.name, platform: device.platform });
    return;
  }
  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': connected\n\n');
    sseSubscribers.add(res);
    const heartbeat = setInterval(() => {
      try {
        if ((res as any).writableEnded || (res as any).destroyed) {
          clearInterval(heartbeat);
          sseSubscribers.delete(res);
          return;
        }
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseSubscribers.delete(res);
      }
    }, 25_000);
    const cleanup = () => { clearInterval(heartbeat); sseSubscribers.delete(res); };
    req.on('close', cleanup);
    res.on('close', cleanup);
    return;
  }
  if (method === 'GET' && pathname === '/api/models') {
    const state = deps!.getState();
    const settings = state?.settings || {};
    sendJson(res, 200, {
      providers: (settings.providers || []).filter((p: any) => p.enabled !== false).map((p: any) => ({ id: p.id, name: p.name, models: p.models || [] })),
      activeProvider: settings.activeChatModel?.provider || '',
      activeModel: settings.activeChatModel?.model || '',
      effort: normalizeReasoningEffort(settings.reasoningEffort),
    });
    return;
  }
  if (pathname === '/api/chats' && method === 'GET') {
    const state = deps!.getState();
    const list = (state?.sessions || []).filter((s: any) => s.mode === 'chat')
      .map((s: any) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, messageCount: (s.messages || []).length, createdAt: s.createdAt }))
      .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0));
    sendJson(res, 200, { chats: list });
    return;
  }
  if (pathname === '/api/chats' && method === 'POST') {
    const body = await readBody(req);
    const state = deps!.getState();
    const session = {
      id: newId('s'),
      title: String(body?.title || 'Новый чат').slice(0, 80),
      mode: 'chat',
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    state.sessions = [session, ...(Array.isArray(state.sessions) ? state.sessions : [])];
    if (!state.activeSessionId) state.activeSessionId = session.id;
    deps!.setState(state);
    changed();
    sendJson(res, 200, { id: session.id });
    return;
  }
  const chatMatch = pathname.match(/^\/api\/chats\/([^/]+)(\/messages)?$/);
  if (chatMatch && method === 'GET' && !chatMatch[2]) {
    const state = deps!.getState();
    const session = (state?.sessions || []).find((s: any) => s.id === decodeURIComponent(chatMatch[1]) && s.mode === 'chat');
    if (!session) { sendJson(res, 404, { error: 'not_found' }); return; }
    sendJson(res, 200, { id: session.id, title: session.title, messages: stripAttachments(session.messages || []) });
    return;
  }
  if (chatMatch && method === 'POST' && chatMatch[2] === '/messages') {
    await handleSendMessage(req, res, decodeURIComponent(chatMatch[1]));
    return;
  }
  sendJson(res, 404, { error: 'not_found' });
}

function lanIpv4(): string | null {
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const net of ifaces || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

/** Слушает широковещательный запрос телефона и отвечает своим локальным адресом. */
function startDiscoveryLocked() {
  if (discoverySocket) return;
  try {
    const socket = dgram.createSocket({ type: 'udp4' });
    socket.on('error', () => {
      try { socket.close(); } catch {}
      if (discoverySocket === socket) discoverySocket = null;
    });
    socket.on('message', (msg, rinfo) => {
      if (!msg.toString().includes('NEXUS_PHONE_DISCOVERY')) return;
      const ip = lanIpv4();
      if (!ip) return;
      const reply = Buffer.from(`NEXUS_PHONE_URL=http://${ip}:${PHONE_PORT}`);
      socket.send(reply, rinfo.port, rinfo.address);
    });
    socket.bind(PHONE_DISCOVERY_PORT, '0.0.0.0');
    discoverySocket = socket;
  } catch {
    discoverySocket = null;
  }
}

function startServerLocked() {
  if (server || !deps) return;
  server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      try { sendJson(res, 500, { error: 'server_error', errorText: String(err?.message || err) }); } catch {}
    });
  });
  server.on('error', () => { server = null; });
  // Слушаем LAN для телефона. Все API кроме pairing/health защищены bearer-токеном;
  // внешний доступ должен дополнительно ограничиваться firewall/Tailscale.
  try { server.listen(PHONE_PORT, '0.0.0.0'); } catch { server = null; }
  startDiscoveryLocked();
}

function stopServerLocked() {
  if (discoverySocket) { try { discoverySocket.close(); } catch {} discoverySocket = null; }
  if (rotationTimer) { clearInterval(rotationTimer); rotationTimer = null; }
  for (const res of sseSubscribers) { try { res.end(); } catch {} }
  sseSubscribers.clear();
  if (server) { try { server.close(); } catch {} server = null; }
}

export function initPhoneServer(depsArg: PhoneServerDeps) {
  deps = depsArg;
  loadFileState();
  if (fileState.enabled) startServerLocked();
}

export function stopPhoneServer() {
  stopServerLocked();
}

export function getPhoneStatus(): PhoneStatus {
  return publicStatus();
}

export function setPhoneEnabled(enabled: boolean): PhoneStatus {
  loadFileState();
  fileState.enabled = !!enabled;
  if (!enabled) {
    // Плагин выключен — хозяин завершает все сессии телефонов.
    fileState.devices = [];
    stopServerLocked();
    saveFileState();
    // changed() НЕ зовём: это не изменение чатов, а перезагрузка настроек в UI откатывала тумблер.
    return publicStatus();
  }
  rotateCodeNow(); // новое включение = новый код
  startServerLocked();
  saveFileState();
  if (rotationTimer) clearInterval(rotationTimer);
  rotationTimer = setInterval(() => {
    loadFileState();
    if (fileState.enabled && isCodeExpired(fileState.codeExpiresAt)) rotateCodeNow();
  }, 30_000);
  if (typeof rotationTimer.unref === 'function') rotationTimer.unref();
  return publicStatus();
}

export function setPhoneInterval(hours: number): PhoneStatus {
  loadFileState();
  fileState.intervalHours = normalizeIntervalHours(hours);
  fileState.codeExpiresAt = codeExpiresAt(Date.now(), fileState.intervalHours);
  saveFileState();
  return publicStatus();
}

export function rotatePhoneCodeNow(): PhoneStatus {
  loadFileState();
  rotateCodeNow();
  return publicStatus();
}

export function revokePhoneDevice(id: string): PhoneStatus {
  loadFileState();
  fileState.devices = fileState.devices.filter((d) => d.id !== id);
  saveFileState();
  return publicStatus();
}

export function revokeAllPhoneDevices(): PhoneStatus {
  loadFileState();
  fileState.devices = [];
  saveFileState();
  return publicStatus();
}
