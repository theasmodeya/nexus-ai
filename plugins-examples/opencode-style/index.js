// Пример OpenCode-стиль JS-плагина для Onix (v1-совместимый формат OpenCode).
// Копируется в папку плагинов одной кнопкой из каталога «Плагины» или кладётся вручную
// как папка/файл рядом с другими плагинами. Никаких импортов не требуется.
//
// Формат: export default async (ctx) => ({ command, tool, 'chat.message', ... })
// ctx: { directory, worktree, storage.get/set, log, command(name, def), tool(name, def) }

export default async function onixOpenCodeExample(ctx) {
  const id = ctx?.plugin?.id || 'opencode-style';

  return {
    // Slash-команды: появятся в меню по «/» в начале поля чата/агента,
    // а также в палитре команд Ctrl+K как быстрые задачи.
    command: {
      review: {
        description: '🔍 Ревью кода (OpenCode-пример)',
        template: 'Проведи ревью кода: найди баги, риски и места для упрощения. Для каждой проблемы — серьёзность и исправленный фрагмент.',
      },
      explain: {
        description: '💡 Объясни просто (OpenCode-пример)',
        template: 'Объясни этот код простыми словами: что делает, как работает по шагам и где главные риски.',
      },
      kratko: {
        description: '✂️ Объясни кратко (OpenCode-пример)',
        template: 'Объясни максимально кратко, в 3-5 предложениях, без воды.',
      },
    },

    // Инструменты плагина (пока только регистрируются и показываются в карточке плагина).
    tool: {
      'word-count': {
        description: 'Считает слова в тексте',
        execute: async ({ text }) => String(String(text || '').trim().split(/\s+/).filter(Boolean).length),
      },
    },

    // Хук сообщения чата: может изменить текст перед отправкой в модель.
    // Здесь — безобидный пример: «кратко: …» превращается в явную просьбу.
    'chat.message': async (input, output) => {
      try {
        const part = output?.parts?.[0];
        if (part && typeof part.text === 'string' && part.text.startsWith('кратко:')) {
          part.text = 'Объясни кратко: ' + part.text.slice('кратко:'.length).trim();
        }
        // показываем работу storage: считаем, сколько раз хук срабатывал
        const n = Number(ctx?.storage?.get?.('chatMessageCount') || 0) + 1;
        ctx?.storage?.set?.('chatMessageCount', n);
        void id;
      } catch (err) {
        try { ctx?.log?.('chat.message error', err); } catch { /* noop */ }
      }
    },
  };
}
