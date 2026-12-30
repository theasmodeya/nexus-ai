import { useEffect, useRef } from 'react';

interface Spark { x: number; y: number; angle: number; start: number; }

/** Анимация в стиле React Bits ClickSpark: при клике разлетаются искры (canvas поверх интерфейса, клики не перехватывает). */
export default function ClickSpark(props: { sparkColor?: string; sparkSize?: number; sparkRadius?: number; sparkCount?: number; duration?: number }) {
  const { sparkColor = '#8ab4ff', sparkSize = 2, sparkRadius = 18, sparkCount = 8, duration = 520 } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sparksRef = useRef<Spark[]>([]);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const tick = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      const now = performance.now();
      sparksRef.current = sparksRef.current.filter((s) => now - s.start < duration);
      for (const s of sparksRef.current) {
        const t = (now - s.start) / duration;
        const dist = sparkRadius * (1 - (1 - t) * (1 - t));
        const x1 = s.x + Math.cos(s.angle) * dist;
        const y1 = s.y + Math.sin(s.angle) * dist;
        const x2 = s.x + Math.cos(s.angle) * (dist + 6);
        const y2 = s.y + Math.sin(s.angle) * (dist + 6);
        ctx.strokeStyle = sparkColor;
        ctx.globalAlpha = 1 - t;
        ctx.lineWidth = sparkSize;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (sparksRef.current.length) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const now = performance.now();
      for (let i = 0; i < sparkCount; i++) {
        sparksRef.current.push({ x: e.clientX, y: e.clientY, angle: (i / sparkCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4, start: now });
      }
      if (rafRef.current === null) rafRef.current = requestAnimationFrame(tick);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', resize);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [sparkColor, sparkSize, sparkRadius, sparkCount, duration]);

  return <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 9999 }} />;
}
