import React, { useMemo } from 'react';

const BULB_COLORS = ['#ff5d8f', '#ffd166', '#4ade80', '#38bdf8', '#a78bfa', '#fb7185', '#fbbf24', '#22d3ee'];

/** Новогодний декор поверх всего интерфейса: гирлянда сверху и падающий снег. Чисто декоративно (pointer-events: none). */
export default function NewYearDecor() {
  const bulbs = useMemo(
    () =>
      Array.from({ length: 42 }, (_, i) => ({
        color: BULB_COLORS[i % BULB_COLORS.length],
        delay: (i % 7) * 0.22,
        dip: Math.sin(i / 2.6) * 4 + 2,
      })),
    [],
  );
  const flakes = useMemo(
    () =>
      Array.from({ length: 46 }, (_, i) => ({
        left: (i * 37.7 + 11) % 100,
        size: 8 + ((i * 7) % 11),
        duration: 10 + ((i * 13) % 11),
        delay: -((i * 3.7) % 18),
        opacity: 0.4 + ((i * 11) % 55) / 100,
        sway: ((i * 17) % 61) - 30,
        char: i % 6 === 0 ? '❄' : i % 3 === 0 ? '✦' : '•',
      })),
    [],
  );

  return (
    <>
      <div className="ny-garland" aria-hidden="true">
        {bulbs.map((b, i) => (
          <span
            key={`ny-${i}`}
            className="ny-bulb"
            style={{
              background: b.color,
              boxShadow: `0 0 10px ${b.color}, 0 0 22px ${b.color}66`,
              animationDelay: `${b.delay}s`,
              transform: `translateY(${b.dip}px)`,
            }}
          />
        ))}
      </div>
      <div className="ny-snow" aria-hidden="true">
        {flakes.map((f, i) => (
          <span
            key={`ny-${i}`}
            className="ny-flake"
            style={
              {
                left: `${f.left}%`,
                fontSize: f.size,
                opacity: f.opacity,
                animationDuration: `${f.duration}s`,
                animationDelay: `${f.delay}s`,
                ['--ny-sway' as any]: `${f.sway}px`,
              } as React.CSSProperties
            }
          >
            {f.char}
          </span>
        ))}
      </div>
    </>
  );
}
