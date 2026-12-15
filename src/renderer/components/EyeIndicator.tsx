import React, { useEffect, useRef } from 'react';

export type EyePhase = 'idle' | 'reading' | 'writing' | 'done';

// Глаз версии 0.1.3: ASCII-сетка 80x40 на холсте 800x600, та же математика,
// что у загрузочного глаза (dy / 9.0, py / 3.5), розовая радужка и 120 звёзд.
// В покое глаз закрыт линией века, при отправке быстро открывается и «читает».
// accentColor/theme принимаются для совместимости с ChatView и намеренно не используются:
// вид глаза восстановлен как в 0.1.3.
const WIDTH = 800;
const HEIGHT = 600;
const COLS = 80;
const ROWS = 40;
const CELL_W = WIDTH / COLS;
const CELL_H = HEIGHT / ROWS;
const CHARS = ' .:-=+*#%@';

export default function EyeIndicator(props: { phase: EyePhase; progress?: number; accentColor?: string; theme?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<EyePhase>(props.phase);
  const progressRef = useRef(props.progress ?? 0);

  useEffect(() => { phaseRef.current = props.phase; }, [props.phase]);
  useEffect(() => { progressRef.current = props.progress ?? 0; }, [props.progress]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stars = Array.from({ length: 120 }, () => ({
      x: Math.random() * WIDTH,
      y: Math.random() * HEIGHT,
      ch: ['.', '*', '+'][Math.floor(Math.random() * 3)],
    }));

    let raf = 0;
    let frame = 0;
    let last = 0;
    // Сглаживание: глаз плавно едет к целевой открытости/взгляду, а не прыгает.
    let smoothOpen = 0;
    let smoothLookX = 0;
    let smoothLookY = 0;

    const render = (ts: number) => {
      raf = requestAnimationFrame(render);
      if (ts - last < 40) return;
      last = ts;
      frame++;
      const phase = phaseRef.current;
      const progress = Math.max(0, Math.min(1, progressRef.current || 0));

      // Прозрачный фон: глаз висит прямо на фоне приложения, без тёмной подложки.
      ctx.clearRect(0, 0, WIDTH, HEIGHT);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '9px "Courier New", monospace';
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        ctx.fillStyle = (frame + i) % 10 < 5 ? '#444466' : '#8888aa';
        ctx.fillText(s.ch, s.x, s.y);
      }

      let openness = 1;
      let lookX = 0;
      let lookY = 0;
      if (phase === 'idle') {
        // Всегда закрыт в покое: сетка глаза не рисуется, ниже — только веко линией.
        openness = 0;
        lookX = 0;
        lookY = 0;
      } else if (phase === 'reading') {
        // Быстрое, но плавное открытие в начале чтения (smoothstep).
        const openP = Math.min(1, progress / 0.12);
        openness = openP * openP * (3 - 2 * openP);
        const lines = 4;
        const inLine = (progress * lines) % 1;
        lookX = -6 + 12 * inLine;
        lookY = -4.8 + 9.6 * progress;
        // Плавное моргание: провал по косинусу вместо мгновенного среза.
        const blinkCycle = frame % 170;
        if (blinkCycle > 160) openness *= 0.3 + 0.7 * Math.abs(Math.cos(((blinkCycle - 160) / 10) * Math.PI));
      } else if (phase === 'writing') {
        openness = 1;
        const blinkCycleW = frame % 150;
        if (blinkCycleW > 142) openness *= 0.3 + 0.7 * Math.abs(Math.cos(((blinkCycleW - 142) / 8) * Math.PI));
        lookX = Math.sin(frame * 0.03) * 1.2;
        lookY = -5.2;
      } else {
        openness = Math.abs(Math.cos(progress * Math.PI));
        lookX = 0;
        lookY = 0;
      }

      // Плавный переход к целевым значениям (открытие, моргания, движение взгляда).
      const openTarget = Math.max(0, Math.min(1, openness));
      smoothOpen += (openTarget - smoothOpen) * 0.08;
      if (Math.abs(openTarget - smoothOpen) < 0.002) smoothOpen = openTarget;
      smoothLookX += (lookX - smoothLookX) * 0.08;
      smoothLookY += (lookY - smoothLookY) * 0.08;

      const cx = COLS / 2;
      const cy = ROWS / 2;
      ctx.font = 'bold 12px "Courier New", monospace';
      if (phase === 'idle') {
        // Закрытое веко: заметная двойная дуга по центру (глаз виден, но закрыт).
        for (let c = 18; c <= 62; c++) {
          const dx = (c - cx) / 22;
          const row = cy + Math.round((1 - dx * dx) * 1.6);
          const center = Math.abs(dx) < 0.55;
          ctx.fillStyle = center ? '#c4a6e8' : '#7a639e';
          ctx.fillText(center ? '-' : ':', c * CELL_W + CELL_W / 2, row * CELL_H + CELL_H / 2);
          ctx.fillStyle = center ? '#8a6bb5' : '#554466';
          ctx.fillText(center ? '-' : ':', c * CELL_W + CELL_W / 2, (row + 1) * CELL_H + CELL_H / 2);
        }
        // Реснички по краям
        ctx.fillStyle = '#7a639e';
        ctx.fillText(':', 18 * CELL_W + CELL_W / 2, (cy + 2) * CELL_H + CELL_H / 2);
        ctx.fillText(':', 62 * CELL_W + CELL_W / 2, (cy + 2) * CELL_H + CELL_H / 2);
        return;
      }
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const dx = (c - cx) / 22;
          const dy = (r - cy) / 9.0;
          if (Math.abs(dx) >= 1) continue;
          const lidLimit = (1 - dx * dx) * smoothOpen;
          if (Math.abs(dy) >= lidLimit) continue;

          const px = (c - (cx + smoothLookX)) / 7;
          const py = (r - (cy + smoothLookY)) / 3.5;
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
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className="eye-indicator-canvas" aria-hidden="true" />;
}
