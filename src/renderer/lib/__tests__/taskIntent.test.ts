import { describe, expect, it } from 'vitest';
import { classifyTaskIntent } from '../taskIntent';

describe('classifyTaskIntent', () => {
  it('ordinary greeting is chat, not code', () => {
    expect(classifyTaskIntent('привет')).toBe('chat');
    expect(classifyTaskIntent('здравствуйте, как дела?')).toBe('chat');
    expect(classifyTaskIntent('что ты умеешь?')).toBe('chat');
    expect(classifyTaskIntent('что это?', 'plan')).toBe('chat');
    expect(classifyTaskIntent('что это?', 'build')).toBe('chat');
    expect(classifyTaskIntent('посмотри на картинку и скажи, что это')).toBe('chat');
    expect(classifyTaskIntent('объясни простыми словами, что такое async')).toBe('chat');
  });

  it('explicit coding tasks are code', () => {
    expect(classifyTaskIntent('напиши калькулятор на C++')).toBe('code');
    expect(classifyTaskIntent('сделай сайт на HTML')).toBe('code');
    expect(classifyTaskIntent('исправь ошибку в main.cpp')).toBe('code');
    expect(classifyTaskIntent('напиши функцию сортировки на Python')).toBe('code');
  });

  it('explicit plan requests stay plan', () => {
    expect(classifyTaskIntent('составь план приложения')).toBe('plan');
    expect(classifyTaskIntent('спланируй разработку калькулятора')).toBe('plan');
  });

  it('in Build mode ordinary talk stays chat and only explicit asks become code', () => {
    expect(classifyTaskIntent('привет, как дела?', 'build')).toBe('chat');
    expect(classifyTaskIntent('расскажи анекдот', 'build')).toBe('chat');
    expect(classifyTaskIntent('почему небо синее?', 'build')).toBe('chat');
    expect(classifyTaskIntent('посоветуй, что приготовить на ужин', 'build')).toBe('chat');
    expect(classifyTaskIntent('спасибо, понятно', 'plan')).toBe('chat');
    expect(classifyTaskIntent('расскажи про Python', 'build')).toBe('chat');
    expect(classifyTaskIntent('объясни, что такое Python', 'build')).toBe('chat');
    expect(classifyTaskIntent('почему этот код не работает?', 'build')).toBe('chat');
    expect(classifyTaskIntent('сделай приложение «Заметки» на Python', 'build')).toBe('code');
    expect(classifyTaskIntent('напиши калькулятор на C++', 'build')).toBe('code');
  });

  it('respects explicit modes', () => {
    expect(classifyTaskIntent('напиши калькулятор на C++', 'chat')).toBe('chat');
    expect(classifyTaskIntent('привет', 'plan')).toBe('chat');
    expect(classifyTaskIntent('привет', 'build')).toBe('chat');
  });
});
