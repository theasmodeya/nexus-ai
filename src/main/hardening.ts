export function isTrustedAppUrl(raw: string): boolean {
  const value = String(raw || '');
  try {
    const u = new URL(value);
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port === '5173') return true;
    return u.protocol === 'file:' && (!u.hostname || /^localhost$/i.test(u.hostname));
  } catch {
    return false;
  }
}

export function isSafeExternalUrl(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
  } catch {
    return false;
  }
}
