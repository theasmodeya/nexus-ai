export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
}

export function isPrereleaseVersion(raw: string): boolean {
  return !!parseVersion(raw)?.prerelease;
}

export type UpdateKind = 'none' | 'patch' | 'minor' | 'major';

export function parseVersion(raw: string): SemVer | null {
  const m = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease: m[4] || undefined };
}

export function formatVersion(v: SemVer): string {
  return `${v.major}.${v.minor}.${v.patch}${v.prerelease ? '-' + v.prerelease : ''}`;
}

function comparePrerelease(a?: string, b?: string): number {
  if (!a && !b) return 0;
  if (!a && b) return 1; // release > prerelease
  if (a && !b) return -1;
  const pa = String(a).split('.');
  const pb = String(b).split('.');
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = Number(pa[i]);
    const nb = Number(pb[i]);
    const aNum = Number.isFinite(na) && String(na) === pa[i];
    const bNum = Number.isFinite(nb) && String(nb) === pb[i];
    if (aNum && bNum) {
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1; // numeric identifiers have lower precedence than alphanumeric
    } else if (pa[i] !== pb[i]) {
      return pa[i] > pb[i] ? 1 : -1;
    }
  }
  return 0;
}

/** -1 если a < b, 0 если равны, 1 если a > b */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return comparePrerelease(pa.prerelease, pb.prerelease);
}

/**
 * Тип обновления по правилам semver:
 * - мелкое: меняется только 3-е число (patch)   0.2.1 -> 0.2.2
 * - большое: меняется 2-е число (minor), 3-е в 0  0.2.1 -> 0.3.0
 * - крупное: меняется 1-е число (major), остальные в 0  0.9.9 -> 1.0.0
 */
export function getUpdateKind(current: string, latest: string): UpdateKind {
  const c = parseVersion(current);
  const l = parseVersion(latest);
  if (!c || !l) return 'none';
  if (compareVersions(latest, current) <= 0) return 'none';
  if (l.major !== c.major) return 'major';
  if (l.minor !== c.minor) return 'minor';
  return 'patch';
}

export function updateKindLabel(kind: UpdateKind): string {
  switch (kind) {
    case 'patch': return 'мелкое';
    case 'minor': return 'большое';
    case 'major': return 'крупное';
    default: return '';
  }
}

/** Поднять версию на один шаг указанного типа. */
export function bumpVersion(current: string, kind: Exclude<UpdateKind, 'none'>): string {
  const v = parseVersion(current) || { major: 0, minor: 1, patch: 0 };
  if (kind === 'major') return formatVersion({ major: v.major + 1, minor: 0, patch: 0 });
  if (kind === 'minor') return formatVersion({ major: v.major, minor: v.minor + 1, patch: 0 });
  return formatVersion({ major: v.major, minor: v.minor, patch: v.patch + 1 });
}
