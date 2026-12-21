import { describe, expect, it } from 'vitest';
import { detectLanguageAndFile, extractCode, simpleFormat, stageLabelFor } from '../pipeline';

describe('extractCode', () => {
  it('returns empty string for empty input', () => {
    expect(extractCode('')).toBe('');
    expect(extractCode('   ')).toBe('');
  });

  it('extracts a single fenced block', () => {
    expect(extractCode('Вот код:\n```python\nprint(1)\n```\nГотово')).toBe('print(1)');
  });

  it('prefers the longest block over a short first example', () => {
    const text = [
      'Пример использования:',
      '```cpp',
      'foo();',
      '```',
      'А теперь полный код:',
      '```cpp',
      '#include <iostream>',
      'int main() {',
      '  std::cout << "hello";',
      '  return 0;',
      '}',
      '```',
    ].join('\n');
    const code = extractCode(text);
    expect(code).toContain('#include <iostream>');
    expect(code).toContain('int main()');
    expect(code).not.toBe('foo();');
  });

  it('falls back to trimmed raw text when there are no fences', () => {
    expect(extractCode('  int x = 1;\n')).toBe('int x = 1;');
  });
});

describe('simpleFormat', () => {
  it('normalizes line endings, trailing spaces and blank lines', () => {
    expect(simpleFormat('a  \r\n\r\n\r\n\r\nb\t\n')).toBe('a\n\nb\n');
  });

  it('ensures a single trailing newline', () => {
    expect(simpleFormat('code')).toBe('code\n');
    expect(simpleFormat('code\n\n\n')).toBe('code\n');
  });
});

describe('detectLanguageAndFile', () => {
  it('detects C++ calculator', () => {
    const r = detectLanguageAndFile('Сделай калькулятор на C++');
    expect(r.language).toBe('cpp');
    expect(r.fileName).toBe('calculator.cpp');
  });

  it('detects Python by keyword', () => {
    const r = detectLanguageAndFile('Напиши калькулятор на Python');
    expect(r.language).toBe('python');
    expect(r.fileName).toBe('calculator.py');
  });

  it('detects C# by keyword', () => {
    const r = detectLanguageAndFile('Программа сортировки на C#');
    expect(r.language).toBe('csharp');
    expect(r.fileName).toBe('sort.cs');
  });

  it('defaults to C++ main file for unknown tasks', () => {
    const r = detectLanguageAndFile('Сделай что-нибудь');
    expect(r.language).toBe('cpp');
    expect(r.fileName).toBe('main.cpp');
  });
});

describe('stageLabelFor', () => {
  it('uses plan labels in plan mode and agent labels in build mode', () => {
    expect(stageLabelFor('coder', 'plan', 'Кодировщик')).toContain('Аналитик');
    expect(stageLabelFor('reviewer', 'plan', 'Проверяющий')).toContain('Архитектор');
    expect(stageLabelFor('fixer', 'build', 'Исправлятор')).toBe('Исправлятор');
  });

  it('falls back to the agent label for custom stages', () => {
    expect(stageLabelFor('custom', 'plan', '🧪 Тестировщик')).toBe('🧪 Тестировщик');
    expect(stageLabelFor('custom', 'build', '🧪 Тестировщик')).toBe('🧪 Тестировщик');
  });
});
