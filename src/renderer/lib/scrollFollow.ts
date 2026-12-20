// Плавное следование за низом ленты, как в OpenCode: пока пользователь у низа
// (shouldStick), каждый кадр мягко подтягиваем scrollTop к низу (lerp 0.18),
// поэтому новый текст «подплывает» снизу, а не прыгает. Как только пользователь
// прокрутил вверх (shouldStick === false), анимация его не трогает.
export function startStickFollow(
  el: HTMLElement,
  shouldStick: () => boolean,
): () => void {
  let raf = 0;
  let stopped = false;

  function step() {
    if (stopped) return;
    if (shouldStick()) {
      const max = el.scrollHeight - el.clientHeight;
      if (max > 0) {
        const diff = max - el.scrollTop;
        if (Math.abs(diff) > 0.5) {
          el.scrollTop += diff * 0.18;
        } else if (diff !== 0) {
          el.scrollTop = max;
        }
      }
    }
    raf = requestAnimationFrame(step);
  }

  raf = requestAnimationFrame(step);
  return () => {
    stopped = true;
    if (raf) cancelAnimationFrame(raf);
  };
}
