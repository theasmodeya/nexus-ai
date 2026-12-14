import { describe, expect, it } from 'vitest';
import { CHANGELOG, getChangelog } from '../changelog';

describe('changelog', () => {
  it('returns entry for known versions, with or without v prefix', () => {
    expect(getChangelog('0.1.3')?.version).toBe('0.1.3');
    expect(getChangelog('v0.1.3')?.version).toBe('0.1.3');
    expect(getChangelog('0.1.2')?.items.length).toBeGreaterThan(0);
  });

  it('returns null for unknown versions (no modal on first-ever / future versions without notes)', () => {
    expect(getChangelog('0.1.0')).toBeNull();
    expect(getChangelog('9.9.9')).toBeNull();
    expect(getChangelog('')).toBeNull();
  });

  it('every entry has a title and at least one item', () => {
    for (const entry of Object.values(CHANGELOG)) {
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.items.length).toBeGreaterThan(0);
    }
  });
});
