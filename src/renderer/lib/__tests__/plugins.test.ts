import { describe, expect, it } from 'vitest';
import { collectPluginCommands, normalizeContributes, pluginHookEnabled } from '../plugins';
import type { PluginDef } from '../../types';

describe('normalizeContributes', () => {
  it('returns undefined for empty/invalid input', () => {
    expect(normalizeContributes(undefined)).toBeUndefined();
    expect(normalizeContributes(null)).toBeUndefined();
    expect(normalizeContributes({})).toBeUndefined();
    expect(normalizeContributes('nope')).toBeUndefined();
  });

  it('keeps valid commands and drops invalid ones', () => {
    const out = normalizeContributes({
      commands: [
        { id: 'a', title: 'Команда A', prompt: 'Сделай A', target: 'chat' },
        { title: 'Без prompt' },
        { prompt: 'Без title' },
        'garbage',
      ],
    });
    expect(out?.commands).toHaveLength(1);
    expect(out?.commands?.[0]).toEqual({ id: 'a', title: 'Команда A', prompt: 'Сделай A', target: 'chat' });
  });

  it('normalizes unknown target to agent and fills missing id', () => {
    const out = normalizeContributes({ commands: [{ title: 'T', prompt: 'P', target: 'weird' }] });
    expect(out?.commands?.[0].target).toBe('agent');
    expect(out?.commands?.[0].id).toBe('cmd-0');
  });

  it('keeps valid templates and drops invalid ones, clamps language', () => {
    const out = normalizeContributes({
      templates: [
        { language: 'python', fileName: 'main.py', content: 'print(1)' },
        { language: 'java', fileName: 'Main.java', content: 'class Main{}' },
        { language: 'cpp', content: 'no filename' },
      ],
    });
    expect(out?.templates).toHaveLength(2);
    expect(out?.templates?.[0].language).toBe('python');
    expect(out?.templates?.[1].language).toBe('cpp');
  });

  it('keeps only string hooks', () => {
    const out = normalizeContributes({ hooks: ['onExport', 42, null, 'onBeforeWriteFile'] });
    expect(out?.hooks).toEqual(['onExport', 'onBeforeWriteFile']);
  });
});

const plugins: PluginDef[] = [
  {
    id: 'p1',
    name: 'P1',
    description: '',
    enabled: true,
    builtin: false,
    contributes: {
      commands: [
        { id: 'c1', title: 'Agent cmd', prompt: 'do agent', target: 'agent' },
        { id: 'c2', title: 'Any cmd', prompt: 'do any', target: 'any' },
        { id: 'c3', title: 'Chat cmd', prompt: 'do chat', target: 'chat' },
      ],
      hooks: ['onExport'],
    },
  },
  {
    id: 'p2',
    name: 'P2 disabled',
    description: '',
    enabled: false,
    builtin: false,
    contributes: { commands: [{ id: 'c4', title: 'Off', prompt: 'off', target: 'any' }] },
  },
];

describe('collectPluginCommands', () => {
  it('collects agent + any commands for agent target, skipping disabled plugins', () => {
    expect(collectPluginCommands(plugins, 'agent').map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('collects chat + any commands for chat target', () => {
    expect(collectPluginCommands(plugins, 'chat').map((c) => c.id)).toEqual(['c2', 'c3']);
  });
});

describe('pluginHookEnabled', () => {
  it('detects hook from contributes', () => {
    expect(pluginHookEnabled(plugins, 'onExport')).toBe(true);
    expect(pluginHookEnabled(plugins, 'onBeforeWriteFile')).toBe(false);
  });
});
