'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { type LevelBenchmark } from '@/lib/utils/levels';
import { LEVEL_BADGE_PALETTES } from '@/lib/badges/milestones';
import { HexLevelBadge } from '@/components/badges/HexLevelBadge';

const CONFETTI_COLORS = [
  '#2DD4BF',
  '#38BDF8',
  '#A855F7',
  '#FACC15',
  '#FB923C',
  '#EF4444',
  '#10B981',
];

function ConfettiParticles() {
  const particles = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => {
        const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
        const left = ((i * 37 + 13) % 96) + 2;
        const size = 5 + (i % 5) * 1.5;
        const heightRatio = 0.55 + (i % 3) * 0.25;
        const duration = 2.1 + (i % 6) * 0.32;
        const delay = (i % 8) * 0.16;
        const rotation = (i * 47) % 360;

        return {
          key: i,
          color,
          left,
          size,
          height: size * heightRatio,
          duration,
          delay,
          rotation,
          isCircle: i % 3 === 0,
        };
      }),
    []
  );

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {particles.map((p) => (
        <div
          key={p.key}
          className="confetti-particle"
          style={
            {
              left: `${p.left}%`,
              width: `${p.size}px`,
              height: `${p.height}px`,
              backgroundColor: p.color,
              '--fall-duration': `${p.duration}s`,
              '--fall-delay': `${p.delay}s`,
              transform: `rotate(${p.rotation}deg)`,
              borderRadius: p.isCircle ? '50%' : '2px',
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

function CelebratoryFlares({ accentColor }: { accentColor: string }) {
  return (
    <svg
      viewBox="0 0 260 220"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[260px] h-[220px]"
      aria-hidden
    >
      <defs>
        <radialGradient id="levelup-sunburst" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accentColor} stopOpacity="0.38" />
          <stop offset="55%" stopColor="#FACC15" stopOpacity="0.14" />
          <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Sunburst ambient glow */}
      <circle cx="130" cy="110" r="95" fill="url(#levelup-sunburst)" />

      {/* Bursting rays */}
      <g strokeLinecap="round" opacity="0.72">
        <line x1="130" y1="16" x2="130" y2="34" stroke="#FACC15" strokeWidth="3" />
        <line x1="130" y1="186" x2="130" y2="204" stroke="#38BDF8" strokeWidth="3" />
        <line x1="34" y1="110" x2="52" y2="110" stroke="#2DD4BF" strokeWidth="3" />
        <line x1="208" y1="110" x2="226" y2="110" stroke="#FB923C" strokeWidth="3" />
        <line x1="62" y1="42" x2="75" y2="55" stroke="#A855F7" strokeWidth="2.5" />
        <line x1="198" y1="42" x2="185" y2="55" stroke="#10B981" strokeWidth="2.5" />
        <line x1="62" y1="178" x2="75" y2="165" stroke="#EF4444" strokeWidth="2.5" />
        <line x1="198" y1="178" x2="185" y2="165" stroke="#FACC15" strokeWidth="2.5" />
      </g>

      {/* 4-point sparkles */}
      <path
        d="M 48 64 L 51 71 L 58 74 L 51 77 L 48 84 L 45 77 L 38 74 L 45 71 Z"
        fill="#FACC15"
      />
      <path
        d="M 212 58 L 215 65 L 222 68 L 215 71 L 212 78 L 209 71 L 202 68 L 209 65 Z"
        fill="#38BDF8"
      />
      <path
        d="M 206 146 L 208 151 L 213 153 L 208 155 L 206 160 L 204 155 L 199 153 L 204 151 Z"
        fill="#A855F7"
      />
      <path
        d="M 52 146 L 54 151 L 59 153 L 54 155 L 52 160 L 50 155 L 45 153 L 50 151 Z"
        fill="#2DD4BF"
      />

      {/* Geometric confetti dots & pills */}
      <circle cx="80" cy="34" r="4" fill="#FB923C" />
      <circle cx="182" cy="32" r="3.5" fill="#10B981" />
      <circle cx="34" cy="126" r="3" fill="#EF4444" />
      <circle cx="226" cy="128" r="3.5" fill="#FACC15" />
      <rect
        x="76"
        y="174"
        width="10"
        height="4"
        rx="2"
        transform="rotate(-24 76 174)"
        fill="#38BDF8"
      />
      <rect
        x="176"
        y="172"
        width="10"
        height="4"
        rx="2"
        transform="rotate(24 176 172)"
        fill="#2DD4BF"
      />
    </svg>
  );
}

export function LevelUpModal({
  level,
  onClose,
}: {
  level: LevelBenchmark;
  onClose: () => void;
}) {
  const router = useRouter();
  const [isVisible, setIsVisible] = useState(false);
  const palette = LEVEL_BADGE_PALETTES[level.level] || LEVEL_BADGE_PALETTES[1];

  useEffect(() => {
    const t = setTimeout(() => setIsVisible(true), 40);
    return () => clearTimeout(t);
  }, []);

  const handleClose = () => {
    setIsVisible(false);
    setTimeout(onClose, 260);
  };

  const handleViewAllBadges = () => {
    setIsVisible(false);
    setTimeout(() => {
      onClose();
      router.push('/badges');
    }, 180);
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm transition-opacity duration-300 ${
        isVisible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <ConfettiParticles />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="level-up-modal-title"
        className={`relative w-full max-w-sm bg-white dark:bg-[#111830] border border-slate-200 dark:border-[#222A41] rounded-3xl px-6 pt-8 pb-6 shadow-2xl text-center transform transition-all duration-300 ${
          isVisible ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
        }`}
      >
        {/* Top-right X close button */}
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          className="absolute right-4 top-4 grid size-8 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#18213D] dark:hover:text-white transition"
        >
          <X className="size-4" />
        </button>

        {/* Hexagonal Level Badge + Celebratory Vector Flares */}
        <div className="relative mx-auto mb-3 flex h-[170px] w-[220px] items-center justify-center">
          <CelebratoryFlares accentColor={palette.accentGlow} />
          <div className="relative z-10 drop-shadow-[0_12px_24px_rgba(0,0,0,0.22)]">
            <HexLevelBadge level={level.level} size="xl" />
          </div>
        </div>

        <h3
          id="level-up-modal-title"
          className="text-2xl font-black tracking-tight text-slate-900 dark:text-[#F2F5FF] mb-1"
        >
          Level {level.level} Unlocked!
        </h3>
        <p
          className="text-sm font-bold mb-2.5"
          style={{ color: palette.baseFill }}
        >
          {level.title}
        </p>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-[#A3ADC8] mb-6 px-2">
          Congratulations! You reached Level {level.level} in Focalyst and earned a new badge. Keep your momentum going!
        </p>

        <button
          type="button"
          onClick={handleViewAllBadges}
          className="w-full h-11 rounded-2xl font-bold text-sm text-white shadow-lg transition-all active:scale-[0.98] cursor-pointer"
          style={{
            background: 'linear-gradient(135deg, #1951FC 0%, #3781FC 50%, #FF6B00 100%)',
          }}
        >
          View All Badges
        </button>
      </div>
    </div>
  );
}
