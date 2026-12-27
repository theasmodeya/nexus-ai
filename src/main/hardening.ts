export function isTrustedAppUrl(raw: string): boolean {
  const value = String(raw || '');
  if (value.startsWith('http://localhost:5173') || value.startsWith('http://127.0.0.1:5173')) return true;
  if (!value.startsWith('file://')) return false;
  try {
    const u = new URL(value);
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
