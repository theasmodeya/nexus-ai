import React, { useEffect, useRef } from 'react';

// Анимация загрузки "ASCII Eye" — порт Python/tkinter-версии на HTML Canvas:
// звёздное небо, моргание, зрачок следит за курсором, розовая радужка с пульсацией.
const WIDTH = 800;
const HEIGHT = 600;
const COLS = 80;
const ROWS = 40;
const CELL_W = WIDTH / COLS;
const CELL_H = HEIGHT / ROWS;
const CHARS = ' .:-=+*#%@';

interface Star {
  x: number;
  y: number;
  ch: string;
}

export default function AsciiEyeLoader() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stars: Star[] = Array.from({ length: 120 }, () => ({
      x: Math.random() * WIDTH,
      y: Math.random() * HEIGHT,
      ch: ['.', '*', '+'][Math.floor(Math.random() * 3)],
    }));

    let mouseX = WIDTH / 2;
    let mouseY = HEIGHT / 2;
    const onMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mouseX = ((e.clientX - rect.left) / rect.width) * WIDTH;
      mouseY = ((e.clientY - rect.top) / rect.height) * HEIGHT;
    };
    window.addEventListener('mousemove', onMouseMove);

    let raf = 0;
    let frame = 0;
    let last = 0;

    const render = (ts: number) => {
      raf = requestAnimationFrame(render);
      if (ts - last < 40) return; // ~25 fps, как root.after(40) в оригинале
      last = ts;
      frame++;

      ctx.fillStyle = '#05050a';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      // Мерцающие звёзды
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '10px "Courier New", monospace';
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        ctx.fillStyle = (frame + i) % 10 < 5 ? '#444466' : '#8888aa';
        ctx.fillText(s.ch, s.x, s.y);
      }

      // Моргание: цикл 120 кадров, закрытие в последней части цикла
      const blinkCycle = (frame % 120) / 120;
      const openness = blinkCycle > 0.85
        ? Math.abs(Math.cos(((blinkCycle - 0.85) / 0.15) * Math.PI))
        : 1;

      // Зрачок смотрит в сторону курсора
      const lookX = ((mouseX - WIDTH / 2) / (WIDTH / 2)) * 6;
      const lookY = ((mouseY - HEIGHT / 2) / (HEIGHT / 2)) * 3;
      const cx = COLS / 2;
      const cy = ROWS / 2;

      ctx.font = 'bold 12px "Courier New", monospace';
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const dx = (c - cx) / 22;
          const dy = (r - cy) / 9;
          if (Math.abs(dx) >= 1) continue;
          const lidLimit = (1 - dx * dx) * openness;
          if (Math.abs(dy) >= lidLimit) continue;

          const px = (c - (cx + lookX)) / 7;
          const py = (r - (cy + lookY)) / 3.5;
          const dist = Math.sqrt(px * px + py * py);

          let char: string;
          let color: string;
          if (dist < 0.45) {
            char = '@';
            color = '#ffffff';
          } else if (dist < 0.95) {
            const pulse = Math.sin(frame * 0.1 + dist * 5);
            let idx = Math.floor((1 - dist) * (CHARS.length - 1) + pulse);
            idx = Math.max(1, Math.min(CHARS.length - 1, idx));
            char = CHARS[idx];
            color = dist < 0.7 ? '#ff66b2' : '#cc3385';
          } else {
            char = (r + c) % 2 === 0 ? '.' : ':';
            color = '#554466';
          }
          ctx.fillStyle = color;
          ctx.fillText(char, c * CELL_W + CELL_W / 2, r * CELL_H + CELL_H / 2);
        }
      }
    };

    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, []);

  return <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className="ascii-eye-canvas" aria-hidden="true" />;
}
