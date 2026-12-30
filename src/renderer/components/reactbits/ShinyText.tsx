import React from 'react';

/** Анимация в стиле React Bits ShinyText: по тексту пробегает блик. */
export default function ShinyText(props: {
  text: string;
  className?: string;
  disabled?: boolean;
  speed?: number;
  color?: string;
  shineColor?: string;
  style?: React.CSSProperties;
}) {
  const { text, className, disabled = false, speed = 3, color = '#8b93a7', shineColor = '#ffffff', style } = props;
  return (
    <span
      className={`rb-shiny-text ${className || ''}`}
      style={{
        animationDuration: `${speed}s`,
        animationPlayState: disabled ? 'paused' : 'running',
        backgroundImage: `linear-gradient(110deg, ${color} 40%, ${shineColor} 50%, ${color} 60%)`,
        ...style,
      }}
    >
      {text}
    </span>
  );
}
