// Плавное листание колесом мыши: вместо резкого скачка на deltaY анимируем
// позицию к цели через requestAnimationFrame (ease-out). Нативный скролл
// (клавиатура PageUp/PageDown, перетаскивание скроллбара, тач) не перехватываем —
// за него отвечает CSS scroll-behavior: smooth.
export function attachSmoothWheel(el: HTMLElement): () => void {
  let target: number | null = null;
  let raf = 0;

  function step() {
    if (target === null) {
      raf = 0;
      return;
    }
    const current = el.scrollTop;
    const diff = target - current;
    if (Math.abs(diff) < 1) {
      el.scrollTop = target;
      target = null;
      raf = 0;
      return;
    }
    el.scrollTop = current + diff * 0.22;
    raf = requestAnimationFrame(step);
  }

  function cancel() {
    target = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function onWheel(e: WheelEvent) {
    if (e.ctrlKey || e.metaKey) return; // Ctrl+колесо — зум, не прокрутка
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // горизонтальный скролл — нативно
    const t = e.target as HTMLElement | null;
    // Внутри вложенно скроллящихся блоков (код, таблицы) — родная прокрутка
    if (t?.closest('pre, .code-block-wrap, .md-preview, textarea, input, select')) return;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 33; // строки -> пиксели
    else if (e.deltaMode === 2) delta *= el.clientHeight; // страницы
    const atTop = el.scrollTop <= 0 && delta < 0;
    const atBottom = el.scrollTop >= max && delta > 0;
    if (atTop || atBottom) return; // на краю — отдаём скролл родителю/странице
    e.preventDefault();
    const base = target ?? el.scrollTop;
    target = Math.max(0, Math.min(max, base + delta));
    if (!raf) raf = requestAnimationFrame(step);
  }

  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('pointerdown', cancel);
  el.addEventListener('touchstart', cancel, { passive: true });
  return () => {
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('pointerdown', cancel);
    el.removeEventListener('touchstart', cancel);
    cancel();
  };
}
