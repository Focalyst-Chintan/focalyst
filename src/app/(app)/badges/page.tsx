'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { ArrowLeft, Award, Sparkles } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { usePlan } from '@/context/PlanContext';
import { createClient } from '@/lib/supabase';
import { LEVELS, getLevelFromXp } from '@/lib/xp/levels';
import {
  LEVEL_BADGES,
  STREAK_BADGES,
  loadAllUserBadges,
  type UnlockedBadgeMap,
} from '@/lib/badges/milestones';
import { HexLevelBadge } from '@/components/badges/HexLevelBadge';
import { StreakScallopBadge } from '@/components/badges/StreakScallopBadge';

const LevelUpModal = dynamic(
  () => import('@/components/insights/LevelUpModal').then((m) => m.LevelUpModal),
  { ssr: false }
);

export default function BadgesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { habits } = usePlan();

  const [totalXP, setTotalXP] = useState(0);
  const [maxDbStreak, setMaxDbStreak] = useState(0);
  const [unlockedMap, setUnlockedMap] = useState<UnlockedBadgeMap>({});
  const [loading, setLoading] = useState(true);
  const [showTestModal, setShowTestModal] = useState(false);

  const testLevel5 = useMemo(
    () => LEVELS.find((l) => l.level === 5) || LEVELS[0],
    []
  );

  const maxPlanStreak = useMemo(() => {
    return habits.reduce(
      (max, h) => Math.max(max, h.longest_streak || 0, h.current_streak || 0),
      0
    );
  }, [habits]);

  useEffect(() => {
    let active = true;

    async function loadBadges() {
      if (!user) {
        setLoading(false);
        return;
      }

      try {
        const supabase = createClient();

        const [{ data: userRow }, { data: habitRows }] = await Promise.all([
          supabase
            .from('users')
            .select('total_xp, current_level')
            .eq('id', user.id)
            .maybeSingle(),
          supabase
            .from('habits')
            .select('current_streak, longest_streak')
            .eq('user_id', user.id),
        ]);

        const xp = Number(userRow?.total_xp || 0);
        const derivedLevel = getLevelFromXp(xp).level;
        const currentLevel = Math.max(derivedLevel, Number(userRow?.current_level || 1));

        let dbMaxStreak = 0;
        if (Array.isArray(habitRows)) {
          for (const row of habitRows) {
            dbMaxStreak = Math.max(
              dbMaxStreak,
              Number(row.longest_streak || 0),
              Number(row.current_streak || 0)
            );
          }
        }

        const effectiveMaxStreak = Math.max(dbMaxStreak, maxPlanStreak);
        const merged = await loadAllUserBadges(user.id, currentLevel, effectiveMaxStreak);

        if (!active) return;
        setTotalXP(xp);
        setMaxDbStreak(effectiveMaxStreak);
        setUnlockedMap(merged);
      } catch {
        // fallback handled inside loadAllUserBadges
      } finally {
        if (active) setLoading(false);
      }
    }

    loadBadges();
    return () => {
      active = false;
    };
  }, [user, maxPlanStreak]);

  const currentLevel = useMemo(() => getLevelFromXp(totalXP).level, [totalXP]);
  const effectiveStreak = Math.max(maxDbStreak, maxPlanStreak);

  const unlockedLevelsCount = useMemo(() => {
    return LEVEL_BADGES.filter(
      (b) => Boolean(unlockedMap[b.badgeKey]) || b.level <= currentLevel
    ).length;
  }, [unlockedMap, currentLevel]);

  const unlockedStreaksCount = useMemo(() => {
    return STREAK_BADGES.filter(
      (b) => Boolean(unlockedMap[b.badgeKey]) || b.days <= effectiveStreak
    ).length;
  }, [unlockedMap, effectiveStreak]);

  const totalUnlockedCount = unlockedLevelsCount + unlockedStreaksCount;

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--ink)] pb-16">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 pt-5 sm:pt-8">
        {/* Top Header */}
        <header className="flex items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.history.length > 1) {
                  router.back();
                } else {
                  router.push('/insights');
                }
              }}
              aria-label="Go back to Insights"
              className="grid size-10 place-items-center rounded-2xl bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--surface-2)] transition cursor-pointer"
            >
              <ArrowLeft className="size-5" />
            </button>
            <div>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[var(--ink)]">
                Badges
              </h1>
              <p className="text-xs sm:text-sm text-[var(--ink-2)]">
                Your XP milestones and habit streak achievements
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTestModal(true)}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[var(--surface)] border border-[var(--line)] px-3 py-2 text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-2)] transition cursor-pointer shadow-sm"
            >
              <Sparkles className="size-3.5 text-[#1951FC]" />
              Test Pop-Up
            </button>
            <div className="inline-flex items-center gap-2 rounded-2xl bg-[var(--surface)] border border-[var(--line)] px-4 py-2 shadow-sm">
              <Award className="size-4 text-[#FF6B00]" />
              <span className="text-sm font-bold tabular-nums text-[var(--ink)]">
                {totalUnlockedCount} Badges
              </span>
            </div>
          </div>
        </header>

        {loading ? (
          <div className="space-y-8">
            <div className="rounded-3xl bg-[var(--surface)] border border-[var(--line)] p-6">
              <div className="h-5 w-40 rounded-lg bg-[var(--surface-2)] animate-pulse mb-6" />
              <div className="grid grid-cols-3 gap-4 sm:gap-6">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-36 rounded-2xl bg-[var(--surface-2)] animate-pulse"
                  />
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Section 1: Levels Unlocked */}
            <section className="rounded-3xl bg-[var(--surface)] border border-[var(--line)] p-5 sm:p-7 shadow-[var(--shadow-1)]">
              <div className="flex items-center justify-between gap-4 mb-6">
                <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-[var(--ink-2)]">
                  LEVELS UNLOCKED
                </h2>
                <span className="inline-flex items-center rounded-full bg-[var(--surface-2)] px-3 py-1 text-xs font-bold tabular-nums text-[var(--ink)]">
                  {unlockedLevelsCount}/{LEVEL_BADGES.length}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 sm:gap-5">
                {LEVEL_BADGES.map((badge) => {
                  const isUnlocked =
                    Boolean(unlockedMap[badge.badgeKey]) || badge.level <= currentLevel;

                  return (
                    <div
                      key={badge.badgeKey}
                      className={`flex flex-col items-center text-center rounded-2xl border p-3 sm:p-4 transition ${
                        isUnlocked
                          ? 'bg-[var(--surface-2)]/65 border-[var(--line-strong)]'
                          : 'bg-[var(--surface-2)]/30 border-[var(--line)] opacity-75'
                      }`}
                    >
                      <div className="mb-2.5 flex items-center justify-center">
                        <HexLevelBadge
                          level={badge.level}
                          locked={!isUnlocked}
                          size="md"
                        />
                      </div>
                      <p className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-snug">
                        Level {badge.level} · {badge.title}
                      </p>
                      <p className="mt-0.5 text-[11px] sm:text-xs font-medium tabular-nums text-[var(--ink-3)]">
                        {badge.xp.toLocaleString()} XP
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Section 2: Habit Streaks */}
            <section className="rounded-3xl bg-[var(--surface)] border border-[var(--line)] p-5 sm:p-7 shadow-[var(--shadow-1)]">
              <div className="flex items-center justify-between gap-4 mb-6">
                <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-[var(--ink-2)]">
                  HABIT STREAKS
                </h2>
                <span className="inline-flex items-center rounded-full bg-[var(--surface-2)] px-3 py-1 text-xs font-bold tabular-nums text-[var(--ink)]">
                  {unlockedStreaksCount}/{STREAK_BADGES.length}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 sm:gap-5">
                {STREAK_BADGES.map((badge) => {
                  const isUnlocked =
                    Boolean(unlockedMap[badge.badgeKey]) || badge.days <= effectiveStreak;

                  return (
                    <div
                      key={badge.badgeKey}
                      className={`flex flex-col items-center text-center rounded-2xl border p-3 sm:p-4 transition ${
                        isUnlocked
                          ? 'bg-[var(--surface-2)]/65 border-[var(--line-strong)]'
                          : 'bg-[var(--surface-2)]/30 border-[var(--line)] opacity-75'
                      }`}
                    >
                      <div className="mb-2.5 flex items-center justify-center">
                        <StreakScallopBadge
                          days={badge.days}
                          locked={!isUnlocked}
                          size="md"
                        />
                      </div>
                      <p className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-snug">
                        {badge.label}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>

      {showTestModal && (
        <LevelUpModal
          level={testLevel5}
          onClose={() => setShowTestModal(false)}
        />
      )}
    </div>
  );
}
