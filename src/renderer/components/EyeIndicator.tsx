import React, { useEffect, useRef } from 'react';

export type EyePhase = 'idle' | 'reading' | 'writing' | 'done';

// Спокойный «глаз» над сообщениями: прозрачный фон, миндалевидный контур,
// радужка в акцентном цвете приложения. В покое глаз закрыт аккуратной
// линией века с ресничками, при отправке быстро открывается и «читает»
// сообщение (взгляд скользит по строкам), потом «пишет» ответ.
const WIDTH = 800;
const HEIGHT = 300;
const CX = WIDTH / 2;
const CY = 148;
const HALF_W = 272;
const HALF_H = 94;

function shadeHex(hex: string, amt: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return hex;
  const num = parseInt(m[1], 16);
  const clamp01 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp01((num >> 16) + amt);
  const g = clamp01(((num >> 8) & 0xff) + amt);
  const b = clamp01((num & 0xff) + amt);
  return `rgb(${r},${g},${b})`;
}

export default function EyeIndicator(props: { phase: EyePhase; progress?: number; accentColor?: string; theme?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<EyePhase>(props.phase);
  const progressRef = useRef(props.progress ?? 0);
  const accentRef = useRef(props.accentColor);
  const themeRef = useRef(props.theme);

  useEffect(() => { phaseRef.current = props.phase; }, [props.phase]);
  useEffect(() => { progressRef.current = props.progress ?? 0; }, [props.progress]);
  useEffect(() => { accentRef.current = props.accentColor; }, [props.accentColor]);
  useEffect(() => { themeRef.current = props.theme; }, [props.theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stars = Array.from({ length: 42 }, (_, i) => ({
      x: ((i * 173 + 41) % WIDTH) + ((i * 29) % 17),
      y: ((i * 89 + 23) % HEIGHT) + ((i * 13) % 11),
      r: i % 5 === 0 ? 1.9 : 1.2,
      tw: i * 0.9,
    }));

    let raf = 0;
    let frame = 0;
    let last = 0;

    const quadPoint = (p0: number, pc: number, p1: number, t: number) =>
      (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * pc + t * t * p1;

    const render = (ts: number) => {
      raf = requestAnimationFrame(render);
      if (ts - last < 40) return;
      last = ts;
      frame++;
      if (document.hidden) return;
      const phase = phaseRef.current;
      if (phase === 'idle' && frame % 5 !== 0) return; // в покое рисуем редко (~5 fps вместо 25)
      const progress = Math.max(0, Math.min(1, progressRef.current || 0));
      const light = themeRef.current === 'light';
      const accent = accentRef.current && /^#?[0-9a-f]{6}$/i.test(accentRef.current.trim()) ? accentRef.current : '#8f7cff';
      const irisInner = shadeHex(accent, 55);
      const irisOuter = shadeHex(accent, -45);
      const outline = light ? 'rgba(62,76,110,0.55)' : 'rgba(176,188,220,0.5)';
      const lidLine = light ? 'rgba(62,76,110,0.8)' : 'rgba(196,208,235,0.75)';

      let openness = 1;
      let lookX = 0;
      let lookY = 0;
      if (phase === 'idle') {
        openness = 0;
      } else if (phase === 'reading') {
        openness = progress < 0.12 ? progress / 0.12 : 1;
        const inLine = (progress * 4) % 1;
        lookX = -26 + 52 * inLine;
        lookY = -13 + 26 * progress;
        if (frame % 170 > 164) openness *= 0.25;
      } else if (phase === 'writing') {
        openness = 1;
        if (frame % 150 > 145) openness = 0.18;
        lookX = Math.sin(frame * 0.03) * 5;
        lookY = -10;
      } else {
        openness = Math.max(0.12, Math.abs(Math.cos(progress * Math.PI)));
      }

      ctx.clearRect(0, 0, WIDTH, HEIGHT);

      // Мягкое свечение за глазом.
      const glow = ctx.createRadialGradient(CX, CY, 30, CX, CY, HALF_W * 1.15);
      glow.addColorStop(0, light ? 'rgba(130,120,220,0.12)' : 'rgba(150,130,255,0.14)');
      glow.addColorStop(1, 'rgba(150,130,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      // Редкие звёзды вокруг — очень приглушённые, не спорят с глазом.
      for (const s of stars) {
        const a = 0.1 + 0.12 * (0.5 + 0.5 * Math.sin(ts / 900 + s.tw));
        ctx.fillStyle = light ? `rgba(90,104,140,${a})` : `rgba(150,164,205,${a})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Закрытый глаз в покое: одна мягкая дуга века (центр чуть ниже), над ней —
      // складка и слабый купол верхнего века от тех же концов; реснички — редкие
      // изогнутые штрихи веером вниз, без нижней линии (иначе похоже на зубы/рот).
      if (openness < 0.05) {
        const lidL = CX - HALF_W + 42;
        const lidR = CX + HALF_W - 42;
        const lidEndY = CY - 8;
        const lidCtrlY = CY + 40;
        // Купол верхнего века: от концов линии века вверх, очень слабый.
        ctx.strokeStyle = outline;
        ctx.globalAlpha = 0.32;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(lidL, lidEndY);
        ctx.quadraticCurveTo(CX, CY - 118, lidR, lidEndY);
        ctx.stroke();
        ctx.globalAlpha = 1;
        // Складка века параллельна линии века, выше неё, концы внутри — без пересечений.
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(lidL + 70, lidEndY - 18);
        ctx.quadraticCurveTo(CX, CY - 84, lidR - 70, lidEndY - 18);
        ctx.stroke();
        ctx.globalAlpha = 1;
        // Реснички: изогнутые, веером наружу-вниз, разной длины.
        ctx.strokeStyle = lidLine;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        for (let i = 0; i <= 6; i++) {
          const t = 0.18 + i * 0.107;
          const x = quadPoint(lidL, CX, lidR, t);
          const y = quadPoint(lidEndY, lidCtrlY, lidEndY, t);
          const len = 10 + 10 * Math.sin(Math.PI * t);
          const drift = (t - 0.5) * 26;
          ctx.beginPath();
          ctx.moveTo(x, y + 2);
          ctx.quadraticCurveTo(x + drift * 0.4, y + len * 0.7, x + drift, y + len);
          ctx.stroke();
        }
        // Главная линия века — в акцентном цвете.
        ctx.strokeStyle = accent;
        ctx.globalAlpha = light ? 0.6 : 0.72;
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.moveTo(lidL, lidEndY);
        ctx.quadraticCurveTo(CX, lidCtrlY, lidR, lidEndY);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return;
      }

      const left = CX - HALF_W;
      const right = CX + HALF_W;
      // Середины верхнего/нижнего века; при закрытом глазе обе почти совпадают у CY.
      const topMid = CY - HALF_H * openness + (1 - openness) * 10;
      const botMid = CY + HALF_H * 0.82 * openness + (1 - openness) * 17;
      const topCtrl = 2 * topMid - CY;
      const botCtrl = 2 * botMid - CY;

      const almond = () => {
        ctx.beginPath();
        ctx.moveTo(left, CY);
        ctx.quadraticCurveTo(CX, topCtrl, right, CY);
        ctx.quadraticCurveTo(CX, botCtrl, left, CY);
        ctx.closePath();
      };

      // Тело глаза.
      almond();
      const bodyGrad = ctx.createLinearGradient(0, CY - HALF_H, 0, CY + HALF_H);
      if (light) {
        bodyGrad.addColorStop(0, 'rgba(255,255,255,0.65)');
        bodyGrad.addColorStop(1, 'rgba(225,230,245,0.5)');
      } else {
        bodyGrad.addColorStop(0, 'rgba(210,220,245,0.09)');
        bodyGrad.addColorStop(1, 'rgba(180,190,225,0.04)');
      }
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      if (openness > 0.06) {
        // Радужка с зрачком и бликом, обрезанная контуром глаза.
        ctx.save();
        almond();
        ctx.clip();
        const ix = CX + lookX;
        const iy = CY + lookY;
        const ir = 57;
        const irisGrad = ctx.createRadialGradient(ix, iy, 8, ix, iy, ir);
        irisGrad.addColorStop(0, irisInner);
        irisGrad.addColorStop(0.62, accent.startsWith('#') ? accent : irisInner);
        irisGrad.addColorStop(1, irisOuter);
        ctx.fillStyle = irisGrad;
        ctx.beginPath();
        ctx.arc(ix, iy, ir, 0, Math.PI * 2);
        ctx.fill();
        // Тонкие кольца текстуры радужки.
        ctx.globalAlpha = 0.22;
        ctx.strokeStyle = '#ffffff';
        for (const rr of [34, 44, 52]) {
          ctx.beginPath();
          ctx.arc(ix, iy, rr, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        // Зрачок и блики.
        ctx.fillStyle = '#101018';
        ctx.beginPath();
        ctx.arc(ix, iy, 23, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath();
        ctx.arc(ix - 9, iy - 11, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath();
        ctx.arc(ix + 13, iy + 10, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Складка века: та же кривая, что верхнее веко, но выше на ~20px и короче.
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= 32; i++) {
        const t = 0.18 + i * 0.02;
        const x = quadPoint(left, CX, right, t);
        const y = quadPoint(CY, topCtrl, CY, t) - 20 - (1 - openness) * 4;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Реснички по верхнему веку — изогнутые веером наружу/вверх, только середина.
      ctx.strokeStyle = lidLine;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      for (let i = 0; i <= 6; i++) {
        const t = 0.2 + i * 0.1;
        const x = quadPoint(left, CX, right, t);
        const y = quadPoint(CY, topCtrl, CY, t);
        const len = 8 + 6 * Math.sin(Math.PI * t);
        const drift = (t - 0.5) * 24;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + drift * 0.4, y - len * 0.7, x + drift, y - len);
        ctx.stroke();
      }

      // Нижнее веко — тонкая спокойная линия.
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left, CY);
      ctx.quadraticCurveTo(CX, botCtrl, right, CY);
      ctx.stroke();

      // Верхнее веко — главная линия: ярче по центру, в акцентном оттенке.
      ctx.strokeStyle = accent;
      ctx.globalAlpha = light ? 0.55 : 0.65;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(left, CY);
      ctx.quadraticCurveTo(CX, topCtrl, right, CY);
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className="eye-indicator-canvas" aria-hidden="true" />;
}
