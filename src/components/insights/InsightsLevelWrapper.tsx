'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { Award, Sparkles } from 'lucide-react';
import { FocusLevelCard } from './FocusLevelCard';
import { LevelDropdownTimeline } from './LevelDropdownTimeline';
import { LEVEL_BENCHMARKS, getLevelFromXP } from '@/lib/utils/levels';
import { syncLevelBadges } from '@/lib/badges/milestones';
import { useAuth } from '@/context/AuthContext';

const LevelUpModal = dynamic(
  () => import('./LevelUpModal').then((m) => m.LevelUpModal),
  { ssr: false }
);

const LEVEL_STORAGE_KEY = 'focalyst_last_known_xp_level';

export function InsightsLevelWrapper({ totalXP }: { totalXP: number }) {
  const router = useRouter();
  const { user } = useAuth();
  const [isTimelineOpen, setIsTimelineOpen] = useState(false);
  const [showLevelUpModal, setShowLevelUpModal] = useState(false);
  const [modalLevelNumber, setModalLevelNumber] = useState<number | null>(null);
  const initializedRef = useRef(false);

  const levelState = getLevelFromXP(totalXP);
  const currentLevel = levelState.current.level;

  // Support ?previewLevelUp=<1-15> query param for instant preview
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const previewParam = params.get('previewLevelUp');
      if (previewParam) {
        const parsed = Math.max(1, Math.min(15, parseInt(previewParam, 10) || 5));
        const timer = setTimeout(() => {
          setModalLevelNumber(parsed);
          setShowLevelUpModal(true);
        }, 50);
        return () => clearTimeout(timer);
      }
    } catch {
      // ignore URL parsing errors
    }
  }, []);

  // Detect level-up on load / when totalXP updates & sync level badges
  useEffect(() => {
    syncLevelBadges(currentLevel, user?.id);

    try {
      const stored = localStorage.getItem(LEVEL_STORAGE_KEY);
      const lastKnownLevel = stored ? parseInt(stored, 10) : 0;

      if (lastKnownLevel > 0 && currentLevel > lastKnownLevel) {
        const timer = setTimeout(() => {
          setModalLevelNumber(currentLevel);
          setShowLevelUpModal(true);
        }, 0);
        localStorage.setItem(LEVEL_STORAGE_KEY, String(currentLevel));
        initializedRef.current = true;
        return () => clearTimeout(timer);
      }

      if (totalXP > 0 || !initializedRef.current) {
        localStorage.setItem(LEVEL_STORAGE_KEY, String(currentLevel));
        initializedRef.current = true;
      }
    } catch {
      // localStorage not available — silently skip
    }
  }, [currentLevel, totalXP, user?.id]);

  // Listen for live XP awards to register badges & show LevelUpModal immediately
  useEffect(() => {
    const handleXpAwarded = (e: Event) => {
      const detail = (e as CustomEvent<{ level?: number }>).detail;
      const awardedLevel = Number(detail?.level || 0);
      if (!awardedLevel) return;

      syncLevelBadges(awardedLevel, user?.id);

      try {
        const stored = localStorage.getItem(LEVEL_STORAGE_KEY);
        const lastKnownLevel = stored ? parseInt(stored, 10) : 0;
        if (lastKnownLevel > 0 && awardedLevel > lastKnownLevel) {
          setModalLevelNumber(awardedLevel);
          setShowLevelUpModal(true);
        }
        localStorage.setItem(LEVEL_STORAGE_KEY, String(awardedLevel));
      } catch {
        // ignore storage errors
      }
    };

    window.addEventListener('fx:xp-awarded', handleXpAwarded);
    return () => window.removeEventListener('fx:xp-awarded', handleXpAwarded);
  }, [user?.id]);

  const modalLevel =
    (modalLevelNumber && LEVEL_BENCHMARKS.find((l) => l.level === modalLevelNumber)) ||
    levelState.current;

  return (
    <div className="mb-4">
      <FocusLevelCard
        levelState={levelState}
        isOpen={isTimelineOpen}
        onToggle={() => setIsTimelineOpen((prev) => !prev)}
      />

      <div className="mt-2.5 flex items-center justify-end gap-2">
        {process.env.NODE_ENV === 'development' && (
          <button
            type="button"
            onClick={() => {
              setModalLevelNumber(Math.min(15, currentLevel + 1));
              setShowLevelUpModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-xs font-semibold text-ink-2 border border-line hover:text-ink transition cursor-pointer"
          >
            <Sparkles size={13} className="text-[#1951FC]" />
            Preview Level-Up
          </button>
        )}
        <button
          type="button"
          onClick={() => router.push('/badges')}
          className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink border border-line hover:bg-surface-2 transition cursor-pointer"
        >
          <Award size={14} className="text-[#FF6B00]" />
          View All Badges
        </button>
      </div>

      <LevelDropdownTimeline levelState={levelState} isOpen={isTimelineOpen} />

      {showLevelUpModal && (
        <LevelUpModal
          level={modalLevel}
          onClose={() => {
            setShowLevelUpModal(false);
            setModalLevelNumber(null);
          }}
        />
      )}
    </div>
  );
}
