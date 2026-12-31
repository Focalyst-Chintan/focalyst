'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { Award, ChevronRight, Sparkles } from 'lucide-react';
import { LevelTimelineItem } from './LevelTimelineItem';
import { LEVEL_BENCHMARKS, type LevelState } from '@/lib/utils/levels';

const LevelUpModal = dynamic(
  () => import('./LevelUpModal').then((m) => m.LevelUpModal),
  { ssr: false }
);

export function LevelDropdownTimeline({
  levelState,
  isOpen,
}: {
  levelState: LevelState;
  isOpen: boolean;
}) {
  const router = useRouter();
  const [showTestModal, setShowTestModal] = useState(false);
  const { current, next, totalXP, progress, xpRemaining } = levelState;

  const level5 = LEVEL_BENCHMARKS.find((l) => l.level === 5) || LEVEL_BENCHMARKS[0];

  return (
    <div
      id="level-timeline-dropdown"
      className="overflow-hidden transition-all duration-500 ease-in-out"
      style={{
        maxHeight: isOpen ? '75vh' : '0px',
        opacity: isOpen ? 1 : 0,
      }}
    >
      <div className="bg-[var(--m-surface)] border border-line rounded-[24px] p-5 mt-3 max-h-[65vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 className="m-title-3 text-ink shrink-0">Level Timeline</h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowTestModal(true)}
              className="inline-flex items-center gap-1 rounded-full bg-surface-2 border border-line px-2.5 py-1 text-[11px] font-semibold text-ink-2 hover:text-ink transition cursor-pointer"
            >
              <Sparkles size={12} className="text-[#1951FC]" />
              Test Pop-Up
            </button>
            <button
              type="button"
              onClick={() => router.push('/badges')}
              className="inline-flex items-center gap-1 rounded-full bg-surface-2 border border-line px-3 py-1 text-[11px] font-semibold text-ink hover:bg-surface-3 transition cursor-pointer"
            >
              <Award size={12} className="text-[#FF6B00]" />
              See Badges
              <ChevronRight size={12} className="text-ink-3" />
            </button>
          </div>
        </div>

        <div className="relative">
          {LEVEL_BENCHMARKS.map((benchmark, index) => {
            const isCompleted = totalXP >= benchmark.xp && benchmark.level !== current.level;
            const isCurrent = benchmark.level === current.level;
            const isLocked = totalXP < benchmark.xp;

            return (
              <LevelTimelineItem
                key={benchmark.level}
                benchmark={benchmark}
                isCompleted={isCompleted}
                isCurrent={isCurrent}
                isLocked={isLocked}
                totalXP={totalXP}
                nextBenchmark={next}
                progress={progress}
                xpRemaining={xpRemaining}
                isLast={index === LEVEL_BENCHMARKS.length - 1}
              />
            );
          })}
        </div>

        <div className="mt-4 pt-3 border-t border-line">
          <button
            type="button"
            onClick={() => router.push('/badges')}
            className="w-full h-10 rounded-xl bg-[#1951FC] hover:bg-[#0B2CB1] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer"
          >
            <Award size={14} />
            See Badges
          </button>
        </div>
      </div>

      {showTestModal && (
        <LevelUpModal
          level={level5}
          onClose={() => setShowTestModal(false)}
        />
      )}
    </div>
  );
}
