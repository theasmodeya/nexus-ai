import { describe, expect, it } from 'vitest';
import {
  BUNDLED_CATALOG,
  CatalogEntry,
  catalogCategories,
  filterCatalogEntries,
  isCatalogInstallable,
  mergeCatalogEntries,
  sanitizeCatalogEntry,
} from '../pluginCatalog';

describe('plugin catalog', () => {
  it('bundled catalog has installable packs and github ideas', () => {
    expect(BUNDLED_CATALOG.length).toBeGreaterThanOrEqual(10);
    const installable = BUNDLED_CATALOG.filter(isCatalogInstallable);
    expect(installable.length).toBeGreaterThanOrEqual(7);
    for (const e of installable) expect(e.bundledExample).toBeTruthy();
    const ideas = BUNDLED_CATALOG.filter((e) => !isCatalogInstallable(e));
    expect(ideas.length).toBeGreaterThanOrEqual(5);
    for (const e of ideas) expect(e.sourceUrl).toMatch(/^https:\/\//);
  });

  it('bundled ids are unique and sanitized-stable', () => {
    const ids = BUNDLED_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of BUNDLED_CATALOG) {
      expect(sanitizeCatalogEntry(e)).toMatchObject({ id: e.id, name: e.name });
    }
  });

  it('sanitize rejects broken ids and non-https urls', () => {
    expect(sanitizeCatalogEntry(null)).toBeNull();
    expect(sanitizeCatalogEntry({ name: 'X' })).toBeNull();
    expect(sanitizeCatalogEntry({ id: '../evil', name: 'X' })).toBeNull();
    expect(sanitizeCatalogEntry({ id: 'bad id', name: 'X' })).toBeNull();
    const ok = sanitizeCatalogEntry({
      id: 'remote-pack',
      name: ' Remote Pack ',
      description: 'd',
      category: 'Ревью',
      tags: ['a', 5, 'b'],
      manifestUrl: 'http://insecure.example/plugin.json',
      sourceUrl: 'https://github.com/example/repo',
      bundledExample: '../escape',
    });
    expect(ok).not.toBeNull();
    expect(ok!.name).toBe('Remote Pack');
    expect(ok!.manifestUrl).toBeUndefined();
    expect(ok!.sourceUrl).toBe('https://github.com/example/repo');
    expect(ok!.bundledExample).toBeUndefined();
    expect(ok!.tags).toEqual(['a', 'b']);
    expect(isCatalogInstallable(ok!)).toBe(false);
  });

  it('merge: remote does not override bundled by id, bundled wins', () => {
    const bundled: CatalogEntry[] = [
      { id: 'a', name: 'A', description: '', category: 'X' },
      { id: 'b', name: 'B', description: '', category: 'Y' },
    ];
    const remote: CatalogEntry[] = [
      { id: 'b', name: 'B2', description: '', category: 'Y' },
      { id: 'c', name: 'C', description: '', category: 'Z' },
    ];
    const merged = mergeCatalogEntries(bundled, remote);
    expect(merged.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(merged[1].name).toBe('B');
  });

  it('filter by query (name/description/tags) and category', () => {
    const entries: CatalogEntry[] = [
      { id: 'a', name: 'Ревью кода', description: 'находит баги', category: 'Ревью', tags: ['баги'] },
      { id: 'b', name: 'Калькулятор', description: 'шаблон', category: 'Шаблоны' },
    ];
    expect(filterCatalogEntries(entries, 'баги', '').map((e) => e.id)).toEqual(['a']);
    expect(filterCatalogEntries(entries, '', 'Шаблоны').map((e) => e.id)).toEqual(['b']);
    expect(filterCatalogEntries(entries, 'неттакого', '')).toEqual([]);
    expect(catalogCategories(entries)).toEqual(['Ревью', 'Шаблоны'].sort((x, y) => x.localeCompare(y, 'ru')));
  });
});
