import { DeviceEventEmitter } from 'react-native';
import { supabase } from './supabase';
import { apiFetch } from '../services/apiClient';
import { syncLevelBadges } from './badgeMilestones';
import {
  LEVEL_BENCHMARKS,
  getLevelFromXP,
  type LevelBenchmark,
} from './levelBenchmarks';

export { LEVEL_BENCHMARKS, getLevelFromXP, type LevelBenchmark };

const awardedIdempotencyKeys = new Set<string>();

export async function awardXP(amount: number, source: string, idempotencyKey?: string): Promise<void> {
  try {
    if (idempotencyKey) {
      if (awardedIdempotencyKeys.has(idempotencyKey)) {
        return;
      }
      awardedIdempotencyKeys.add(idempotencyKey);
    }

    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid || amount <= 0) return;

    const res = await apiFetch<{ total_xp: number; current_level: number }>('/api/xp', {
      method: 'POST',
      body: JSON.stringify({
        amount,
        source,
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      }),
    });

    const newTotalXP = Number(res?.total_xp || 0);
    const { level } = getLevelFromXP(newTotalXP);

    void syncLevelBadges(level, uid);
    DeviceEventEmitter.emit('showXpPopup', { amount, source });
  } catch (e) {
    console.warn('Error awarding XP:', e);
  }
}
