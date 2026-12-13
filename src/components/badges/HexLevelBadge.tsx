'use client';

import React, { useId } from 'react';
import { LEVEL_BADGE_PALETTES } from '@/lib/badges/milestones';

export type BadgeSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_PX: Record<BadgeSize, number> = {
  sm: 56,
  md: 76,
  lg: 96,
  xl: 120,
};

// Rounded hexagon path centered at (50, 50) in a 100x100 viewBox
// Radius = 44 (outer), 37 (inner recessed)
const OUTER_HEX_PATH =
  'M 45.5 7.6 Q 50 5 54.5 7.6 L 83.6 24.4 Q 88.1 27 88.1 32.2 L 88.1 65.8 Q 88.1 71 83.6 73.6 L 54.5 90.4 Q 50 93 45.5 90.4 L 16.4 73.6 Q 11.9 71 11.9 65.8 L 11.9 32.2 Q 11.9 27 16.4 24.4 Z';

const INNER_HEX_PATH =
  'M 46.2 14.8 Q 50 12.6 53.8 14.8 L 77.6 28.5 Q 81.4 30.7 81.4 35.1 L 81.4 62.9 Q 81.4 67.3 77.6 69.5 L 53.8 83.2 Q 50 85.4 46.2 83.2 L 22.4 69.5 Q 18.6 67.3 18.6 62.9 L 18.6 35.1 Q 18.6 30.7 22.4 28.5 Z';

export function HexLevelBadge({
  level,
  locked = false,
  size = 'md',
  className = '',
}: {
  level: number;
  locked?: boolean;
  size?: BadgeSize;
  className?: string;
}) {
  const rawId = useId();
  const uid = rawId.replace(/:/g, '');
  const px = SIZE_PX[size];
  const palette = LEVEL_BADGE_PALETTES[level] || LEVEL_BADGE_PALETTES[1];

  const fontSize = level >= 10 ? 34 : 38;

  if (locked) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`select-none ${className}`}
        aria-label={`Level ${level} (Locked)`}
      >
        {/* Bottom 3D extrusion edge */}
        <g transform="translate(0, 4.5)">
          <path
            d={OUTER_HEX_PATH}
            className="fill-[#9CA3AF] dark:fill-[#1B2236]"
          />
        </g>

        {/* Main outer hex */}
        <path
          d={OUTER_HEX_PATH}
          className="fill-[#D1D5DB] dark:fill-[#2A334D] stroke-[#E5E7EB] dark:stroke-[#384466]"
          strokeWidth="2"
        />

        {/* Inner recessed hex */}
        <path
          d={INNER_HEX_PATH}
          className="fill-[#E5E7EB]/60 dark:fill-[#222A41] stroke-[#9CA3AF]/40 dark:stroke-[#4B5563]/60"
          strokeWidth="1.5"
        />

        {/* Level Number */}
        <text
          x="50"
          y="52"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={fontSize}
          fontWeight="900"
          letterSpacing="-0.03em"
          className="fill-[#9CA3AF] dark:fill-[#4B5563]"
          style={{ fontFamily: 'var(--font-inter), system-ui, sans-serif' }}
        >
          {level}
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
      aria-label={`Level ${level} Badge`}
    >
      <defs>
        <clipPath id={`hex-clip-${uid}`}>
          <path d={INNER_HEX_PATH} />
        </clipPath>
        <linearGradient id={`hex-face-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.rimHighlight} />
          <stop offset="55%" stopColor={palette.baseFill} />
          <stop offset="100%" stopColor={palette.innerBevel} />
        </linearGradient>
        <linearGradient id={`hex-sheen-${uid}`} x1="0" y1="0" x2="0.8" y2="0.8">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.46" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {/* Darker bottom 3D extrusion edge */}
      <g transform="translate(0, 5)">
        <path d={OUTER_HEX_PATH} fill={palette.bottomEdge} />
      </g>

      {/* Outer beveled rim & base fill */}
      <path
        d={OUTER_HEX_PATH}
        fill={`url(#hex-face-${uid})`}
        stroke={palette.rimHighlight}
        strokeWidth="2"
      />

      {/* Inner recessed hexagon */}
      <path
        d={INNER_HEX_PATH}
        fill={palette.baseFill}
        stroke={palette.bottomEdge}
        strokeOpacity="0.32"
        strokeWidth="1.5"
      />

      {/* Top-left glossy diagonal sheen */}
      <g clipPath={`url(#hex-clip-${uid})`}>
        <polygon
          points="8,8 82,8 14,78 8,78"
          fill={`url(#hex-sheen-${uid})`}
        />
        <polygon
          points="14,10 56,10 14,52"
          fill="#FFFFFF"
          fillOpacity="0.18"
        />
      </g>

      {/* Subtle highlight behind number for legibility */}
      <text
        x="50"
        y="53"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight="900"
        letterSpacing="-0.03em"
        fill="#FFFFFF"
        fillOpacity="0.22"
        style={{ fontFamily: 'var(--font-inter), system-ui, sans-serif' }}
      >
        {level}
      </text>

      {/* Boldly centered level number */}
      <text
        x="50"
        y="51.5"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight="900"
        letterSpacing="-0.03em"
        fill={palette.numberFill}
        style={{ fontFamily: 'var(--font-inter), system-ui, sans-serif' }}
      >
        {level}
      </text>
    </svg>
  );
}
