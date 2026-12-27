import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { previewCodePlugin } from '../opencodePlugins';

describe('OpenCode plugin discovery', () => {
  it('returns metadata without executing JavaScript during discovery', () => {
    const dir = path.join(process.cwd(), 'plugins-examples', 'opencode-style');
    const preview = previewCodePlugin(dir);
    expect(preview).toMatchObject({ format: 'opencode-js', permissions: ['code'] });
    expect((preview?.description as string) || '').toContain('явного включения');
  });
});
