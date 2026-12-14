import { describe, expect, it } from 'vitest';
import { bumpVersion, compareVersions, formatVersion, getUpdateKind, parseVersion } from '../version';

describe('parseVersion / compareVersions', () => {
  it('parses with and without v prefix', () => {
    expect(parseVersion('0.2.1')).toEqual({ major: 0, minor: 2, patch: 1 });
    expect(parseVersion('v1.0.0')).toEqual({ major: 1, minor: 0, patch: 0 });
    expect(parseVersion('bad')).toBeNull();
  });

  it('compares numerically, not lexicographically', () => {
    expect(compareVersions('0.2.10', '0.2.9')).toBe(1);
    expect(compareVersions('0.3.0', '0.2.9')).toBe(1);
    expect(compareVersions('0.2.1', '0.2.1')).toBe(0);
    expect(compareVersions('0.1.9', '0.2.0')).toBe(-1);
  });

  it('formatVersion round-trips', () => {
    expect(formatVersion({ major: 0, minor: 2, patch: 1 })).toBe('0.2.1');
  });
});

describe('getUpdateKind (мелкое = 3-е число, большое = 2-е)', () => {
  it('patch-only change is a small update', () => {
    expect(getUpdateKind('0.2.1', '0.2.2')).toBe('patch');
    expect(getUpdateKind('0.1.0', '0.1.1')).toBe('patch');
  });

  it('minor change is a big update and resets patch', () => {
    expect(getUpdateKind('0.2.1', '0.3.0')).toBe('minor');
    expect(getUpdateKind('0.1.0', '0.2.0')).toBe('minor');
  });

  it('major change is a major update', () => {
    expect(getUpdateKind('0.9.9', '1.0.0')).toBe('major');
  });

  it('same or older version is not an update', () => {
    expect(getUpdateKind('0.2.1', '0.2.1')).toBe('none');
    expect(getUpdateKind('0.2.1', '0.2.0')).toBe('none');
    expect(getUpdateKind('0.2.1', '0.1.9')).toBe('none');
  });
});

describe('bumpVersion', () => {
  it('bumps patch', () => {
    expect(bumpVersion('0.2.1', 'patch')).toBe('0.2.2');
    expect(bumpVersion('0.1.0', 'patch')).toBe('0.1.1');
  });

  it('bumps minor and resets patch', () => {
    expect(bumpVersion('0.2.1', 'minor')).toBe('0.3.0');
    expect(bumpVersion('0.1.0', 'minor')).toBe('0.2.0');
  });

  it('bumps major and resets minor/patch', () => {
    expect(bumpVersion('0.9.9', 'major')).toBe('1.0.0');
  });
});
