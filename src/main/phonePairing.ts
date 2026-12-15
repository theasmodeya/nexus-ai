import crypto from 'crypto';

// Алфавит без похожих символов (0/O, 1/I) — код легко читать с экрана: 32 символа × 5 мест.
export const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIR_CODE_LENGTH = 5;
/** Интервалы обновления кода, доступные в настройках (0 = никогда). */
export const PAIR_CODE_INTERVALS_HOURS = [0, 2, 6, 12, 24, 32, 48, 72];

export function generatePairCode(): string {
  let code = '';
  for (let i = 0; i < PAIR_CODE_LENGTH; i++) {
    code += PAIR_CODE_ALPHABET[crypto.randomInt(PAIR_CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizePairCode(input: unknown): string {
  return String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PAIR_CODE_LENGTH);
}

export function normalizeIntervalHours(v: unknown): number {
  const n = Number(v);
  return PAIR_CODE_INTERVALS_HOURS.includes(n) ? n : 0;
}

export function codeExpiresAt(startedAt: number, intervalHours: number): number | null {
  return intervalHours > 0 ? startedAt + intervalHours * 3600_000 : null;
}

export function isCodeExpired(expiresAt: number | null, now = Date.now()): boolean {
  return expiresAt !== null && now >= expiresAt;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function newDeviceToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}
