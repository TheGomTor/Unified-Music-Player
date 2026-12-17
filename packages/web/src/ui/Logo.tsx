import { useId } from 'react';
import { logoColor, presetOf, useColors } from './colors';
import { useEffectiveTheme } from './themes';

/** The Tunebridge logo (a note whose head is a play button) in the colour picked in Settings › Look. */
export function Logo({ size, className }: { size: number; className?: string }) {
  const id = useId();
  const p = presetOf(logoColor(useColors(), useEffectiveTheme()));
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 432 432" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={p.from} /><stop offset="1" stopColor={p.to} /></linearGradient></defs>
      <rect width="432" height="432" rx="96" fill={`url(#${id})`} />
      <g fill="#fff">
        <path d="M 223.65,94.50 A 13.50,13.50 0 0 1 237.15,108.00 L 237.15,244.80 A 13.50,13.50 0 0 1 210.15,244.80 L 210.15,108.00 A 13.50,13.50 0 0 1 223.65,94.50Z" />
        <path d="M 223.65,99.90 C 264.15,121.50 318.15,130.50 296.55,220.50 C 307.35,166.50 273.15,150.30 235.35,148.50Z" />
        <path d="M 217.62,262.89 Q 240.75,276.30 217.62,289.71 L 158.58,323.73 Q 135.45,337.05 135.45,310.32 L 135.45,242.28 Q 135.45,215.55 158.58,228.87Z" />
      </g>
    </svg>
  );
}
