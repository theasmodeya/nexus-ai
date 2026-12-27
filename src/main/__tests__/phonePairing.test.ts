import { describe, expect, it } from 'vitest';
import {
  PAIR_CODE_ALPHABET,
  PAIR_CODE_INTERVALS_HOURS,
  codeExpiresAt,
  generatePairCode,
  hashToken,
  isCodeExpired,
  newDeviceToken,
  normalizeIntervalHours,
  normalizePairCode,
} from '../phonePairing';
import { isSameOrigin } from '../phoneServer';

describe('phone pairing code', () => {
  it('accepts only the request host origin, including LAN addresses', () => {
    const req = { headers: { host: '192.168.1.20:47831' } } as any;
    expect(isSameOrigin(req, 'http://192.168.1.20:47831')).toBe(true);
    expect(isSameOrigin(req, 'http://192.168.1.21:47831')).toBe(false);
    expect(isSameOrigin(req, 'https://192.168.1.20:47831')).toBe(false);
    expect(isSameOrigin(req, 'http://evil.example')).toBe(false);
  });
  it('generates 5 chars from the unambiguous alphabet', () => {
    for (let i = 0; i < 50; i++) {
      const code = generatePairCode();
      expect(code).toHaveLength(5);
      for (const ch of code) expect(PAIR_CODE_ALPHABET).toContain(ch);
    }
    expect(PAIR_CODE_ALPHABET).not.toContain('0');
    expect(PAIR_CODE_ALPHABET).not.toContain('O');
    expect(PAIR_CODE_ALPHABET).not.toContain('1');
    expect(PAIR_CODE_ALPHABET).not.toContain('I');
  });

  it('normalizes user input (case, spaces, separators)', () => {
    expect(normalizePairCode('k7-x2p ')).toBe('K7X2P');
    expect(normalizePairCode('ab')).toBe('AB');
    expect(normalizePairCode(undefined)).toBe('');
  });

  it('interval is one of the offered values, 0 = never', () => {
    expect(PAIR_CODE_INTERVALS_HOURS).toEqual([0, 2, 6, 12, 24, 32, 48, 72]);
    expect(normalizeIntervalHours(6)).toBe(6);
    expect(normalizeIntervalHours(7)).toBe(0);
    expect(normalizeIntervalHours('12')).toBe(12);
    expect(codeExpiresAt(1000, 0)).toBeNull();
    expect(codeExpiresAt(1000, 2)).toBe(1000 + 2 * 3600_000);
    expect(isCodeExpired(500, 1000)).toBe(true);
    expect(isCodeExpired(2000, 1000)).toBe(false);
    expect(isCodeExpired(null, 1000)).toBe(false);
  });

  it('tokens are long random hex and hashed deterministically', () => {
    const t1 = newDeviceToken();
    const t2 = newDeviceToken();
    expect(t1).toHaveLength(64);
    expect(t1).not.toBe(t2);
    expect(hashToken(t1)).toHaveLength(64);
    expect(hashToken(t1)).toBe(hashToken(t1));
    expect(hashToken(t1)).not.toBe(t1);
  });
});
