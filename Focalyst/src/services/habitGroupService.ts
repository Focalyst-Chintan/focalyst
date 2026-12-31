import { DeviceEventEmitter } from 'react-native';
import { supabase } from '../utils/supabase';
import { apiFetch } from './apiClient';
import { calculateHabitStreak } from '../utils/streak';
import { getDisplayName } from '../utils/displayName';

export const HABIT_GROUP_UPDATED_EVENT = 'FOCALYST_HABIT_GROUP_UPDATED';

export interface GroupLeaderboardMember {
  user_id: string;
  is_me: boolean;
  display_name: string;
  habit_id: string | null;
  habit_name: string;
  streak: number;
  total_days: number;
}

export interface GroupLeaderboardData {
  in_group: boolean;
  group_id?: string;
  invite_code?: string;
  members: GroupLeaderboardMember[];
}

// Local memory cache so opening the Form Group modal shows the existing code in 0ms
let cachedGroupData: GroupLeaderboardData | null = null;

export function getCachedGroupLeaderboard(): GroupLeaderboardData | null {
  return cachedGroupData;
}

function notifyGroupChanged() {
  // IMPORTANT: Do NOT wipe queryCache ('user:') here—that caused Insights to blank into a skeleton!
  DeviceEventEmitter.emit(HABIT_GROUP_UPDATED_EVENT);
}

export async function formOrUpdateHabitGroup(habitId: string): Promise<{
  group_id: string;
  invite_code: string;
  already_in_group: boolean;
}> {
  const existing = await apiFetch<{ groups: Array<{ id: string; invite_code: string }> }>('/api/habit-groups');
  const alreadyInGroup = (existing.groups || []).length > 0;

  const { group } = await apiFetch<{ group: { id: string; invite_code: string } }>('/api/habit-groups', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Focus Pod',
      max_members: 5,
      habit_id: habitId,
    }),
  });

  await fetchMyGroupLeaderboard();
  notifyGroupChanged();
  return {
    group_id: group.id,
    invite_code: group.invite_code || '------',
    already_in_group: alreadyInGroup,
  };
}

export async function joinHabitGroupByCode(
  inviteCode: string,
  habitId: string
): Promise<{ success: boolean; message: string; group_id?: string; creator_name?: string }> {
  const cleanCode = inviteCode.trim().toUpperCase();
  try {
    const { membership } = await apiFetch<{ membership: { group_id: string } }>('/api/habit-groups', {
      method: 'POST',
      body: JSON.stringify({
        action: 'join',
        invite_code: cleanCode,
        habit_id: habitId,
      }),
    });

    await fetchMyGroupLeaderboard();
    notifyGroupChanged();

    return {
      success: true,
      group_id: membership.group_id,
      message: 'Successfully joined the habit group!',
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Could not join habit group.',
    };
  }
}

export async function leaveCurrentHabitGroup(): Promise<void> {
  await apiFetch('/api/habit-groups', { method: 'DELETE' });
  cachedGroupData = { in_group: false, members: [] };
  notifyGroupChanged();
}

export async function fetchMyGroupLeaderboard(): Promise<GroupLeaderboardData> {
  try {
    const { data: authData } = await supabase.auth.getUser();
    const userId = authData?.user?.id;
    if (!userId) return { in_group: false, members: [] };

    const res = await apiFetch<{
      in_group: boolean;
      group_id?: string;
      invite_code?: string;
      members: Array<{
        user_id: string;
        full_name: string | null;
        email: string | null;
        habit_id: string | null;
        habit_name: string | null;
        current_streak: number;
        frequency: string | null;
        custom_days: number[] | null;
        completed_dates: string[];
      }>;
    }>('/api/habit-groups?leaderboard=true');

    if (!res.in_group) {
      cachedGroupData = { in_group: false, members: [] };
      return cachedGroupData;
    }

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    const members: GroupLeaderboardMember[] = (res.members || []).map((m) => {
      const isMe = m.user_id === userId;
      const fallbackName = isMe
        ? getDisplayName({ full_name: m.full_name }, authData?.user) || 'You'
        : m.full_name || (m.email ? m.email.split('@')[0] : 'Member');

      const habitDates = (m.completed_dates || []).map((d) => String(d).slice(0, 10));
      const streak = m.habit_id
        ? calculateHabitStreak(
            { frequency: m.frequency || 'daily', custom_days: m.custom_days },
            habitDates,
            todayStr
          ).currentStreak
        : 0;

      return {
        user_id: m.user_id,
        is_me: isMe,
        display_name: fallbackName,
        habit_id: m.habit_id,
        habit_name: m.habit_name || 'Active Habit',
        streak,
        total_days: habitDates.length,
      };
    });

    members.sort((a, b) => b.streak - a.streak || b.total_days - a.total_days);

    cachedGroupData = {
      in_group: true,
      group_id: res.group_id,
      invite_code: res.invite_code || '------',
      members,
    };
    return cachedGroupData;
  } catch {
    return cachedGroupData || { in_group: false, members: [] };
  }
}
