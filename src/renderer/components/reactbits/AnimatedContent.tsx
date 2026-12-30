import React, { useEffect, useRef, useState } from 'react';

/** Анимация в стиле React Bits AnimatedContent: блок появляется при входе в экран (fade + подъём + размытие). */
export default function AnimatedContent(props: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  distance?: number;
  threshold?: number;
  style?: React.CSSProperties;
}) {
  const { children, className, delay = 0, distance = 28, threshold = 0.12, style } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setVisible(true); return; }
    const io = new IntersectionObserver(
      (entries) => { if (entries[0]?.isIntersecting) { setVisible(true); io.disconnect(); } },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);

  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0) scale(1)' : `translateY(${distance}px) scale(0.985)`,
        filter: visible ? 'blur(0)' : 'blur(6px)',
        transition: `opacity .7s ease ${delay}ms, transform .7s cubic-bezier(.22,1,.36,1) ${delay}ms, filter .7s ease ${delay}ms`,
        willChange: visible ? undefined : 'opacity, transform, filter',
        ...style,
      }}
    >
      {children}
    </div>
  );
}
