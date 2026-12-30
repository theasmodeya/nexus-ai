import { describe, expect, it } from 'vitest';
import { appInstruction, detectAppIdentity, normalizeAppFiles } from '../appIdentity';

describe('detectAppIdentity', () => {
  it('derives a named folder from the request', () => {
    const id = detectAppIdentity('Сделай приложение «Заметки для задач» на Python', 'python', 'main.py');
    expect(id.title).toContain('Заметки');
    expect(id.folder).toBe('zametki-zadach');
    expect(id.files).toEqual(['main.py', 'requirements.txt', 'README.md']);
  });

  it('falls back to a known app type', () => {
    const id = detectAppIdentity('напиши калькулятор на C++', 'cpp', 'calculator.cpp');
    expect(id.title).toBe('Калькулятор');
    expect(id.folder).toBe('kalkulyator');
    expect(id.files).toEqual(['main.cpp', 'README.md']);
  });

  it('html apps get the front-end file set', () => {
    const id = detectAppIdentity('Сделай сайт про котиков', 'html', 'index.html');
    expect(id.files).toEqual(['index.html', 'styles.css', 'script.js', 'README.md']);
    expect(appInstruction(id)).toContain(`${id.folder}/index.html`);
  });
});

describe('normalizeAppFiles', () => {
  it('puts a single-file answer into the app folder and completes the set', () => {
    const id = detectAppIdentity('Сделай приложение «Заметки» на Python', 'python', 'main.py');
    const files = normalizeAppFiles([{ path: 'main.py', content: 'print("hi")\n' }], id);
    expect(files.map((f) => f.path)).toEqual([
      `${id.folder}/main.py`,
      `${id.folder}/requirements.txt`,
      `${id.folder}/README.md`,
    ]);
    expect(files[2].content).toContain('# Заметки');
  });

  it('keeps model paths under the app folder without duplicating it', () => {
    const id = detectAppIdentity('Сделай сайт на HTML', 'html', 'index.html');
    const files = normalizeAppFiles([
      { path: `${id.folder}/index.html`, content: '<html></html>\n' },
      { path: 'styles.css', content: 'body{}\n' },
    ], id);
    expect(files.map((f) => f.path)).toEqual([
      `${id.folder}/index.html`,
      `${id.folder}/styles.css`,
      `${id.folder}/script.js`,
      `${id.folder}/README.md`,
    ]);
  });
});
