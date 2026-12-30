import React from 'react';

/** Анимация в стиле React Bits BlurText: слова проявляются из размытия по очереди. */
export default function BlurText(props: {
  text: string;
  className?: string;
  delay?: number;
  animateBy?: 'words' | 'letters';
}) {
  const { text, className, delay = 90, animateBy = 'words' } = props;
  if (animateBy === 'letters') {
    return (
      <span className={className} aria-label={text} style={{ display: 'inline-block' }}>
        {Array.from(text).map((ch, i) => (
          <span key={i} aria-hidden="true" className="rb-blur-segment" style={{ animationDelay: `${i * delay}ms`, whiteSpace: ch === ' ' ? 'pre' : undefined }}>
            {ch === ' ' ? '\u00A0' : ch}
          </span>
        ))}
      </span>
    );
  }
  const words = text.split(' ');
  return (
    <span className={className} aria-label={text} style={{ display: 'inline-block' }}>
      {words.map((word, i) => (
        <React.Fragment key={i}>
          <span aria-hidden="true" className="rb-blur-segment" style={{ animationDelay: `${i * delay}ms` }}>{word}</span>
          {i < words.length - 1 ? ' ' : null}
        </React.Fragment>
      ))}
    </span>
  );
}
