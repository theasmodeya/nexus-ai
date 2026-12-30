export type TaskIntentKind = 'code' | 'plan' | 'chat';
const codeExt = /\.(?:cpp|cc|cxx|c|h|hpp|cs|py|html?|js|ts|tsx|jsx|sh|rs|go|java)$/i;
const langWords = /(c\+\+|cpp|\bc#\b|csharp|python|питон|javascript|typescript|\bts\b|\bjs\b|html|css|bash|shell|скрипт|rust|golang|\bgo\b|java(?!script)|sql|php|ruby|swift|kotlin)/i;
const codeVerbs = /(напиш|созда|сделай|реализуй|разработай|почини|исправь|оптимизир|рефактор|добавь|измени|перепиш|напиш[а-я]*?\s+(?:программ|функци|класс|код|сайт|приложени|скрипт|алгоритм|игр|калькулятор|бот|сервер|парсер)|собери|проект|программ[а-я]*\b|функци[ияю]\b|класс\b|алгоритм|тест[уы]?\b|юнит)/i;
const fileWords = /\b(?:файл|файла|файле|проект|проекта|ревой|код|программ|приложение|сайт|страниц|модул|компонент|функци)/i;
const questionWords = /(^|\b)(привет|здравств|как дела|что ты умеешь|кто ты|помоги|объясни|расскажи|поясни|что такое|что это|это что|что на картинке|что на фото|опиши картинку|опиши изображение|посмотри на картинку|посмотри на фото|почему|зачем|когда|сколько|какой|какая|какие|можно ли|подскажи|посоветуй|спасибо|пока|хорошо|понятно|отлично|супер|класс)/i;

export function classifyTaskIntent(task: string, mode?: 'build' | 'plan' | 'chat'): TaskIntentKind {
  if (mode === 'chat') return 'chat';
  const text = String(task || '').trim();
  const lower = text.toLowerCase();
  if (!text) return 'chat';
  // Обычный разговор (приветствие, вопрос, запрос про картинку) никогда не
  // превращается в код или план — даже в Build/Plan. Явная код/план-задача ниже побеждает разговорные слова.
  if (questionWords.test(lower) && !codeVerbs.test(lower) && !codeExt.test(text) && !langWords.test(lower)) return 'chat';
  // Вопросы-объяснения («расскажи про Python», «что такое сортировка», «почему код не работает»)
  // остаются разговором, даже если там упомянут язык/код: код — только при явной просьбе создать/исправить.
  const explicitCreate = /(напиш|сдела|созда|разработай|реализуй|почини|исправь|добавь|перепиш|собери|оптимизир|рефактор)/i.test(lower);
  if (questionWords.test(lower) && !explicitCreate && !/(план|спланируй|составь план)/i.test(lower)) return 'chat';
  if (mode === 'plan') {
    // В Plan обычные истории/вопросы без плана остаются разговором, а не планом.
    if (/(план|спланируй|составь план|roadmap|шаг[аи]?\s+реализац)/i.test(lower)) return 'plan';
    if (codeExt.test(text) || langWords.test(lower) || codeVerbs.test(lower) || fileWords.test(lower)) return 'plan';
    return 'chat';
  }
  if (codeExt.test(text) || langWords.test(lower) || codeVerbs.test(lower) || fileWords.test(lower)) {
    return text.length < 80 && /(план|спланируй|составь план)/i.test(lower) ? 'plan' : 'code';
  }
  if (/(план|спланируй|составь план)/i.test(lower)) return 'plan';
  return 'chat';
}
