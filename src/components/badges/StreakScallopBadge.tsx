'use client';

import React, { useId } from 'react';
import type { BadgeSize } from './HexLevelBadge';

const SIZE_PX: Record<BadgeSize, number> = {
  sm: 56,
  md: 76,
  lg: 96,
  xl: 120,
};

/**
 * Generates a symmetric 16-scallop rosette SVG path centered at (50, 50).
 */
function buildScallopPath(lobes = 16, innerR = 39.5, outerR = 46.5): string {
  const parts: string[] = [];
  const step = (Math.PI * 2) / lobes;

  for (let i = 0; i < lobes; i++) {
    const a0 = i * step - Math.PI / 2;
    const aMid = a0 + step / 2;
    const a1 = (i + 1) * step - Math.PI / 2;

    const x0 = 50 + innerR * Math.cos(a0);
    const y0 = 50 + innerR * Math.sin(a0);
    const cx = 50 + outerR * Math.cos(aMid);
    const cy = 50 + outerR * Math.sin(aMid);
    const x1 = 50 + innerR * Math.cos(a1);
    const y1 = 50 + innerR * Math.sin(a1);

    if (i === 0) {
      parts.push(`M ${x0.toFixed(2)} ${y0.toFixed(2)}`);
    }
    parts.push(`Q ${cx.toFixed(2)} ${cy.toFixed(2)} ${x1.toFixed(2)} ${y1.toFixed(2)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

const ROSETTE_PATH = buildScallopPath(16, 39.5, 46.8);

export function StreakScallopBadge({
  days,
  locked = false,
  size = 'md',
  className = '',
}: {
  days: number;
  locked?: boolean;
  size?: BadgeSize;
  className?: string;
}) {
  const rawId = useId();
  const uid = rawId.replace(/:/g, '');
  const px = SIZE_PX[size];
  const fontSize = days >= 100 ? 25 : days >= 10 ? 30 : 34;

  if (locked) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`select-none ${className}`}
        aria-label={`${days}-day streak (Locked)`}
      >
        <defs>
          <clipPath id={`streak-locked-clip-${uid}`}>
            <circle cx="50" cy="50" r="37" />
          </clipPath>
        </defs>

        {/* Muted gray rosette */}
        <path
          d={ROSETTE_PATH}
          className="fill-[#D1D5DB] dark:fill-[#222A41] stroke-[#9CA3AF]/40 dark:stroke-[#2E3856]"
          strokeWidth="1.5"
        />

        {/* Inner circle */}
        <circle
          cx="50"
          cy="50"
          r="37"
          className="fill-[#D1D5DB] dark:fill-[#222A41]"
        />

        {/* Muted flame silhouette */}
        <g clipPath={`url(#streak-locked-clip-${uid})`}>
          <path
            d="M 10 92 C 16 74, 24 66, 30 74 C 33 58, 44 50, 50 62 C 58 48, 70 58, 72 72 C 78 65, 86 73, 90 92 Z"
            className="fill-[#E5E7EB] dark:fill-[#2E3856]"
          />
        </g>

        {/* Centered day number */}
        <text
          x="50"
          y="43"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={fontSize}
          fontWeight="900"
          letterSpacing="-0.03em"
          className="fill-[#FFFFFF] dark:fill-[#6B7591]"
          style={{ fontFamily: 'var(--font-inter), system-ui, sans-serif' }}
        >
          {days}
        </text>
      </svg>
    );
  }

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`select-none ${className}`}
      aria-label={`${days}-day streak badge`}
    >
      <defs>
        <clipPath id={`streak-clip-${uid}`}>
          <circle cx="50" cy="50" r="37.5" />
        </clipPath>
        <linearGradient id={`streak-bg-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#FACC15" />
        </linearGradient>
        <filter id={`streak-text-shadow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.2" floodColor="#B45309" floodOpacity="0.45" />
        </filter>
      </defs>

      {/* Scalloped rosette outer background */}
      <path
        d={ROSETTE_PATH}
        fill={`url(#streak-bg-${uid})`}
        stroke="#EAB308"
        strokeWidth="1.5"
      />

      {/* Inner warm yellow face */}
      <circle
        cx="50"
        cy="50"
        r="37.5"
        fill={`url(#streak-bg-${uid})`}
      />

      {/* Layered rising flames clipped to inner circle */}
      <g clipPath={`url(#streak-clip-${uid})`}>
        {/* Outer red flame layer */}
        <path
          d="M 8 92 C 14 70, 23 62, 29 72 C 33 53, 44 45, 50 60 C 57 44, 69 52, 72 70 C 79 60, 87 69, 92 92 Z"
          fill="#EF4444"
        />
        {/* Mid orange flame layer */}
        <path
          d="M 14 92 C 20 75, 28 69, 34 78 C 38 61, 47 56, 51 67 C 58 55, 67 62, 70 76 C 75 68, 82 75, 86 92 Z"
          fill="#F97316"
        />
        {/* Inner bright orange highlight flame */}
        <path
          d="M 24 92 C 30 80, 36 76, 41 83 C 45 70, 52 67, 56 76 C 61 68, 68 74, 74 92 Z"
          fill="#FB923C"
        />
      </g>

      {/* Subtle inner rim */}
      <circle
        cx="50"
        cy="50"
        r="37.5"
        stroke="#EAB308"
        strokeOpacity="0.35"
        strokeWidth="1"
      />

      {/* Bold white streak day number */}
      <text
        x="50"
        y="42"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight="900"
        letterSpacing="-0.03em"
        fill="#FFFFFF"
        filter={`url(#streak-text-shadow-${uid})`}
        style={{ fontFamily: 'var(--font-inter), system-ui, sans-serif' }}
      >
        {days}
      </text>
    </svg>
  );
}
