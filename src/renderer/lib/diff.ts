export type DiffLineType = 'same' | 'add' | 'del';

export interface DiffLine {
  type: DiffLineType;
  text: string;
}

const LCS_CELL_BUDGET = 400_000;

/**
 * Построчный diff. Для файлов небольшого/среднего размера — точный LCS.
 * Для больших — дешёвый префикс/суффикс-дифф (общие начало и конец как same,
 * середина целиком как del+add), чтобы UI не зависал на пересчёте.
 */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = String(oldText || '').split(/\r?\n/);
  const b = String(newText || '').split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  if (n * m > LCS_CELL_BUDGET) {
    let prefix = 0;
    while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
    const out: DiffLine[] = [];
    for (let i = 0; i < prefix; i++) out.push({ type: 'same', text: a[i] });
    for (let i = prefix; i < n - suffix; i++) out.push({ type: 'del', text: a[i] });
    for (let j = prefix; j < m - suffix; j++) out.push({ type: 'add', text: b[j] });
    for (let i = n - suffix; i < n; i++) out.push({ type: 'same', text: a[i] });
    return out;
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] });
      i++;
    } else {
      out.push({ type: 'add', text: b[j] });
      j++;
    }
  }
  while (i < n) { out.push({ type: 'del', text: a[i] }); i++; }
  while (j < m) { out.push({ type: 'add', text: b[j] }); j++; }
  return out;
}
