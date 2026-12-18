import { createClient } from '@/lib/supabase'
import { apiFetch } from '@/lib/api/client'
import { calculateHabitStreak } from '@/lib/habits/streak'
import { localDateStr } from '@/lib/utils/date'

export interface GroupLeaderboardMember {
    user_id: string
    is_me: boolean
    display_name: string
    habit_id: string | null
    habit_name: string
    streak: number
    total_days: number
}

export interface GroupLeaderboardData {
    in_group: boolean
    group_id?: string
    invite_code?: string
    members: GroupLeaderboardMember[]
}

export async function fetchMyGroupLeaderboard(): Promise<GroupLeaderboardData> {
    try {
        const supabase = createClient()
        const { data: authData } = await supabase.auth.getUser()
        const userId = authData?.user?.id
        if (!userId) return { in_group: false, members: [] }

        const res = await apiFetch<{
            in_group: boolean
            group_id?: string
            invite_code?: string
            members: Array<{
                user_id: string
                full_name: string | null
                email: string | null
                habit_id: string | null
                habit_name: string | null
                current_streak: number
                frequency: string | null
                custom_days: number[] | null
                completed_dates: string[]
            }>
        }>('/api/habit-groups?leaderboard=true')

        if (!res.in_group) {
            return { in_group: false, members: [] }
        }

        const todayStr = localDateStr()
        const members: GroupLeaderboardMember[] = (res.members || []).map((m) => {
            const isMe = m.user_id === userId
            const displayName = m.full_name || (m.email ? m.email.split('@')[0] : 'Member')
            const dates = (m.completed_dates || []).map((d) => String(d).slice(0, 10))
            const streak = m.habit_id
                ? calculateHabitStreak(
                      { frequency: m.frequency || 'daily', custom_days: m.custom_days },
                      dates,
                      todayStr
                  ).currentStreak
                : 0
            return {
                user_id: m.user_id,
                is_me: isMe,
                display_name: displayName,
                habit_id: m.habit_id,
                habit_name: m.habit_name || 'Active Habit',
                streak,
                total_days: dates.length,
            }
        })

        members.sort((a, b) => b.streak - a.streak || b.total_days - a.total_days)

        return {
            in_group: true,
            group_id: res.group_id,
            invite_code: res.invite_code || '------',
            members,
        }
    } catch {
        return { in_group: false, members: [] }
    }
}

export async function formOrUpdateHabitGroup(habitId: string): Promise<{
    group_id: string
    invite_code: string
    already_in_group: boolean
}> {
    const existing = await apiFetch<{ groups: Array<{ id: string; invite_code: string }> }>('/api/habit-groups')
    const alreadyInGroup = (existing.groups || []).length > 0

    const { group } = await apiFetch<{ group: { id: string; invite_code: string } }>('/api/habit-groups', {
        method: 'POST',
        body: JSON.stringify({
            name: 'Focus Pod',
            max_members: 5,
            habit_id: habitId,
        }),
    })

    return {
        group_id: group.id,
        invite_code: group.invite_code || '------',
        already_in_group: alreadyInGroup,
    }
}

export async function joinHabitGroupByCode(
    inviteCode: string,
    habitId: string
): Promise<{ success: boolean; message: string; group_id?: string }> {
    const cleanCode = inviteCode.trim().toUpperCase()
    try {
        const { membership } = await apiFetch<{ membership: { group_id: string } }>('/api/habit-groups', {
            method: 'POST',
            body: JSON.stringify({
                action: 'join',
                invite_code: cleanCode,
                habit_id: habitId,
            }),
        })
        return {
            success: true,
            group_id: membership.group_id,
            message: 'Successfully joined the habit group!',
        }
    } catch (err: any) {
        return {
            success: false,
            message: err?.message || 'Could not join habit group.',
        }
    }
}

export async function leaveCurrentHabitGroup(): Promise<void> {
    await apiFetch('/api/habit-groups', { method: 'DELETE' })
}
