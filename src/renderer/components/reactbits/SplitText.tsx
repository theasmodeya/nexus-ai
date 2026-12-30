import React from 'react';

/** Анимация в стиле React Bits SplitText: буквы поднимаются с размытием по очереди. */
export default function SplitText(props: {
  text: string;
  className?: string;
  delay?: number;
  duration?: number;
  tag?: 'span' | 'div';
}) {
  const { text, className, delay = 35, duration = 650, tag = 'span' } = props;
  const Tag = tag as any;
  const chars = Array.from(text);
  return (
    <Tag className={className} aria-label={text} style={{ display: 'inline-block' }}>
      {chars.map((ch, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="rb-split-char"
          style={{ animationDelay: `${i * delay}ms`, animationDuration: `${duration}ms`, whiteSpace: ch === ' ' ? 'pre' : undefined }}
        >
          {ch === ' ' ? '\u00A0' : ch}
        </span>
      ))}
    </Tag>
  );
}
