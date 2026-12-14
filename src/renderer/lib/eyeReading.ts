// Время «чтения» глазом сообщения пользователя перед началом печати ответа.
// Короткие сообщения читаются быстро, длинные — дольше; между ними плавная
// интерполяция по длине текста. Настройки задают время для коротких и длинных.
export const EYE_SHORT_MAX_CHARS = 200;
export const EYE_LONG_MIN_CHARS = 1500;

export function clampEyeSeconds(v: number | undefined, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(10, Math.max(0.3, n));
}

export function readingDurationMs(text: string, shortSec?: number, longSec?: number): number {
  const short = clampEyeSeconds(shortSec, 1.0) * 1000;
  // Длинное сообщение не может читаться БЫСТРЕЕ короткого: если настройки инвертированы — клампим.
  const long = Math.max(clampEyeSeconds(longSec, 3.5) * 1000, short);
  const len = String(text || '').trim().length;
  if (len <= EYE_SHORT_MAX_CHARS) return Math.round(short);
  if (len >= EYE_LONG_MIN_CHARS) return Math.round(long);
  const t = (len - EYE_SHORT_MAX_CHARS) / (EYE_LONG_MIN_CHARS - EYE_SHORT_MAX_CHARS);
  return Math.round(short + (long - short) * t);
}
