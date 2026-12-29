import { app, safeStorage, shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { isSafeExternalUrl } from './hardening';

export function openExternalSafe(url: string): boolean {
  if (!isSafeExternalUrl(url)) return false;
  void shell.openExternal(url);
  return true;
}

export function killProcessTree(child: ReturnType<typeof spawn>): void {
  try {
    const pid = child.pid;
    if (process.platform === 'win32' && pid) {
      spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      return;
    }
  } catch {}
  try { child.kill('SIGKILL'); } catch {}
}

export function getStorePath() {
  return path.join(app.getPath('userData'), 'nexus-store.json');
}

export function encryptStateForDisk(data: Record<string, unknown>): Record<string, unknown> {
  try {
    const clone: any = JSON.parse(JSON.stringify(data));
    const providers = clone?.state?.settings?.providers;
    if (Array.isArray(providers)) {
      const canEncrypt = safeStorage.isEncryptionAvailable();
      for (const p of providers) {
        const key = String(p?.apiKey || '');
        if (!key || key.startsWith('__nexus_')) continue;
        try {
          p.apiKey = canEncrypt
            ? '__nexus_enc__:' + safeStorage.encryptString(key).toString('base64')
            : '__nexus_plain__:' + Buffer.from(key, 'utf-8').toString('base64');
        } catch {}
      }
    }
    return clone;
  } catch {
    return data;
  }
}

export function decryptStateFromDisk(data: Record<string, unknown>): Record<string, unknown> {
  try {
    const clone: any = JSON.parse(JSON.stringify(data));
    const providers = clone?.state?.settings?.providers;
    if (Array.isArray(providers)) {
      for (const p of providers) {
        const v = String(p?.apiKey || '');
        if (v.startsWith('__nexus_enc__:')) {
          try { p.apiKey = safeStorage.decryptString(Buffer.from(v.slice('__nexus_enc__:'.length), 'base64')); } catch { p.apiKey = ''; }
        } else if (v.startsWith('__nexus_plain__:')) {
          try { p.apiKey = Buffer.from(v.slice('__nexus_plain__:'.length), 'base64').toString('utf-8'); } catch { p.apiKey = ''; }
        }
      }
    }
    return clone;
  } catch {
    return data;
  }
}

export function readStore(): Record<string, unknown> {
  try {
    const p = getStorePath();
    if (!fs.existsSync(p)) return {};
    return decryptStateFromDisk(JSON.parse(fs.readFileSync(p, 'utf-8')));
  } catch {
    return {};
  }
}

export function writeStore(data: Record<string, unknown>) {
  const dir = path.dirname(getStorePath());
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.nexus-store.tmp-${process.pid}`);
  fs.writeFileSync(tmp, JSON.stringify(encryptStateForDisk(data), null, 2), 'utf-8');
  fs.renameSync(tmp, getStorePath());
}

