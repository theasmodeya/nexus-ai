import { describe, expect, it } from 'vitest';
import { isSafeExternalUrl, isTrustedAppUrl } from '../hardening';

describe('main process hardening helpers', () => {
  it('rejects non-http external navigation targets', () => {
    expect(isSafeExternalUrl('https://example.com/path')).toBe(true);
    expect(isSafeExternalUrl('http://example.com/path')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///C:/Windows/System32/cmd.exe')).toBe(false);
    expect(isSafeExternalUrl('mshta:http://evil.example/a')).toBe(false);
    expect(isSafeExternalUrl('')).toBe(false);
  });

  it('only trusted app origins are allowed', () => {
    expect(isTrustedAppUrl('file:///C:/app/index.html')).toBe(true);
    expect(isTrustedAppUrl('file://localhost/C:/app/index.html')).toBe(true);
    expect(isTrustedAppUrl('http://localhost:5173/')).toBe(true);
    expect(isTrustedAppUrl('http://127.0.0.1:5173/')).toBe(true);
    expect(isTrustedAppUrl('http://localhost:5173.evil.example/')).toBe(false);
    expect(isTrustedAppUrl('http://localhost:51730/')).toBe(false);
    expect(isTrustedAppUrl('https://evil.example')).toBe(false);
    expect(isTrustedAppUrl('file://evil.example/share')).toBe(false);
    expect(isTrustedAppUrl('http://localhost:5174/')).toBe(false);
  });
});
