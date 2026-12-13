import { createClient } from '@/lib/supabase';
import { apiFetch } from '@/lib/api/client';
import { emitDataChanged } from '@/lib/events';
import { getLevelFromXp } from './levels';
import { syncLevelBadges } from '@/lib/badges/milestones';

const inFlightXp = new Set<string>();

/**
 * Awards XP to the current user via Azure-backed /api/xp.
 */
export async function awardXP(
  amount: number,
  source: string,
  idempotencyKey?: string
): Promise<void> {
  if (amount <= 0) return;

  if (idempotencyKey) {
    if (inFlightXp.has(idempotencyKey)) return;
    try {
      if (typeof window !== 'undefined' && localStorage.getItem(`xp_${idempotencyKey}`)) {
        return;
      }
    } catch {}
    inFlightXp.add(idempotencyKey);
  }

  try {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;

    const res = await apiFetch<{ total_xp: number; current_level: number }>('/api/xp', {
      method: 'POST',
      body: JSON.stringify({
        amount,
        source,
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      }),
    });

    const newTotalXP = Number(res?.total_xp || 0);
    const { level, title } = getLevelFromXp(newTotalXP);

    if (idempotencyKey && typeof window !== 'undefined') {
      try {
        localStorage.setItem(`xp_${idempotencyKey}`, '1');
      } catch {}
    }

    await syncLevelBadges(level, uid);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('fx:xp-awarded', {
          detail: { amount, source, totalXp: newTotalXP, level, title },
        })
      );
      emitDataChanged('focus');
    }
  } catch (e) {
    console.warn('Error awarding XP:', e);
  } finally {
    if (idempotencyKey) {
      inFlightXp.delete(idempotencyKey);
    }
  }
}
