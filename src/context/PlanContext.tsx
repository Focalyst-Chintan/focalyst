'use client'

import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import { apiFetch } from '@/lib/api/client'
import { useAuth } from '@/context/AuthContext'
import { FREE_TIER_LIMITS, isFreePlan } from '@/lib/featureGates'
import { localDateStr } from '@/lib/utils/date'
import { onDataChanged, emitDataChanged } from '@/lib/events'
import { awardXP } from '@/lib/xp/award'
import { useData } from '@/lib/data/useData'
import { useSWRConfig } from 'swr'
import { useToast } from '@/components/desktop/ui/Toast'
import { calculateHabitStreak } from '@/lib/habits/streak'
import { syncStreakBadges } from '@/lib/badges/milestones'

// ── Types ──
export interface TaskItem {
    id: string
    title: string
    is_completed: boolean
    start_date: string
    end_date: string
    tags: string[]
    priority: Priority
    reminders: boolean
    position?: number
    completed_at?: string | null
    due_date?: string | null
}

export interface HabitItem {
    id: string
    name: string
    current_streak: number
    longest_streak?: number
    completed_today: boolean
    start_date: string
    end_date: string
    repeat_days: number[]
    all_days: boolean
    reminders: boolean
    reminder_time: string
    position?: number
    completedDates: string[] // Array of 'YYYY-MM-DD' strings from creation date
    created_at: string // ISO timestamp of habit creation
    icon?: string
    color?: string
}

export interface Reminder {
    id: string
    title: string
    date: string        // YYYY-MM-DD
    start_time: string  // HH:mm
    end_time: string    // HH:mm
    all_day: boolean
    repeat: 'never' | 'daily' | 'weekly' | 'monthly'
}

interface PlanContextType {
    tasks: TaskItem[]
    habits: HabitItem[]
    reminders: Reminder[]
    loading: boolean
    error: string | null
    addTask: (task: Omit<TaskItem, 'id'>) => void
    updateTask: (id: string, updates: Partial<TaskItem>) => void
    deleteTask: (id: string) => void
    reorderTasks: (newOrder: TaskItem[]) => void
    addHabit: (habit: Omit<HabitItem, 'id'>) => Promise<boolean>
    updateHabit: (id: string, updates: Partial<HabitItem>) => void
    deleteHabit: (id: string) => void
    addReminder: (reminder: Omit<Reminder, 'id'>) => void
    updateReminder: (id: string, updates: Partial<Reminder>) => void
    deleteReminder: (id: string) => void
    getRemindersForDate: (dateStr: string) => Reminder[]
    getTodayEventCount: () => number
    refreshData: () => Promise<void>
}

const PlanContext = createContext<PlanContextType | null>(null)

let nextId = 100

function genId(): string {
    return String(nextId++)
}

function todayStr(): string {
    return localDateStr()
}

// ── Mock Data (fallback when Supabase is unavailable) ──
const MOCK_TASKS: TaskItem[] = []

const MOCK_HABITS: HabitItem[] = []

const MOCK_REMINDERS: Reminder[] = []


export type Priority = 'high' | 'medium' | 'low'

export const PRIORITY_WEIGHT: Record<Priority, number> = {
    high: 1,
    medium: 2,
    low: 3,
}

export function normalizePriority(value: unknown): Priority {
    if (value === 'high' || value === 1 || value === '1') return 'high'
    if (value === 'low' || value === 3 || value === '3') return 'low'
    return 'medium'
}

export function PlanProvider({ children }: { children: ReactNode }) {
    const router = useRouter()
    const { user, plan } = useAuth()
    const { mutate } = useSWRConfig()
    const toast = useToast()
    const [tasks, setTasks] = useState<TaskItem[]>([])
    const [habits, setHabits] = useState<HabitItem[]>([])
    const [reminders, setReminders] = useState<Reminder[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [useSupabase, setUseSupabase] = useState(true)

    const pendingDeleteTasks = useRef<Map<string, { item: TaskItem; timeoutId: ReturnType<typeof setTimeout> }>>(new Map())
    const pendingDeleteHabits = useRef<Map<string, { item: HabitItem; timeoutId: ReturnType<typeof setTimeout> }>>(new Map())
    const pendingDeleteReminders = useRef<Map<string, { item: Reminder; timeoutId: ReturnType<typeof setTimeout> }>>(new Map())

    // ── Fetchers for SWR (Azure PostgreSQL via /api/*) ──
    const fetchTasksFromDb = useCallback(async (): Promise<TaskItem[]> => {
        if (!user) return MOCK_TASKS
        const { tasks: taskData } = await apiFetch<{ tasks: any[] }>('/api/tasks?limit=100')

        type DbTask = {
            id: string
            title: string
            is_completed: boolean
            due_date: string | null
            completed_at: string | null
            tags: string[] | null
            priority: unknown
            reminder_time: string | null
        }
        const seen = new Set<string>()
        return (taskData as unknown as DbTask[] || [])
            .filter((t) => {
                if (seen.has(t.id)) return false
                seen.add(t.id)
                return true
            })
            .map((t) => ({
                id: t.id,
                title: t.title,
                is_completed: t.is_completed,
                start_date: t.due_date || '',
                end_date: t.due_date || '',
                due_date: t.due_date || null,
                completed_at: t.completed_at || null,
                tags: t.tags || [],
                priority: normalizePriority(t.priority),
                reminders: !!t.reminder_time,
            }))
    }, [user])

    const fetchHabitsFromDb = useCallback(async (): Promise<HabitItem[]> => {
        if (!user) return MOCK_HABITS
        const { habits: habitData } = await apiFetch<{ habits: any[] }>('/api/habits?active=true')

        const habitIds = (habitData || []).map((h: any) => h.id)
        const todayCompletions: string[] = []
        const habitCompletions: Record<string, string[]> = {}

        if (habitIds.length > 0) {
            const earliestCreated = (habitData || []).reduce((min: string, h: any) => {
                const d = h.created_at ? h.created_at.split('T')[0] : todayStr()
                return d < min ? d : min
            }, todayStr())

            const { logs: logData } = await apiFetch<{ logs: any[] }>(
                `/api/habits/log?since=${encodeURIComponent(earliestCreated)}`
            )

            const today = todayStr()
            for (const log of logData || []) {
                const cDate = String(log.completed_date || '').slice(0, 10)
                if (cDate === today) {
                    todayCompletions.push(log.habit_id)
                }
                if (!habitCompletions[log.habit_id]) {
                    habitCompletions[log.habit_id] = []
                }
                habitCompletions[log.habit_id].push(cDate)
            }
        }

        let maxHabitStreak = 0
        const mappedHabits = (habitData || []).map((h: any) => {
            const completedDates = habitCompletions[h.id] || []
            const { currentStreak, bestStreak } = calculateHabitStreak(
                { frequency: h.frequency, custom_days: h.custom_days },
                completedDates,
                todayStr()
            )
            const longestStreak = Math.max(Number(h.longest_streak || 0), bestStreak, currentStreak)
            if (longestStreak > maxHabitStreak) {
                maxHabitStreak = longestStreak
            }
            return {
                id: h.id,
                name: h.name,
                current_streak: currentStreak,
                longest_streak: longestStreak,
                completed_today: todayCompletions.includes(h.id),
                start_date: '',
                end_date: '',
                repeat_days: h.custom_days || [0, 1, 2, 3, 4, 5, 6],
                all_days: h.frequency === 'daily',
                reminders: !!h.reminder_time,
                reminder_time: h.reminder_time || '07:00',
                position: h.position,
                completedDates,
                created_at: h.created_at || new Date().toISOString(),
                icon: h.icon || '🎯',
                color: h.color || '#3B82F6',
            }
        })

        if (maxHabitStreak > 0) {
            void syncStreakBadges(maxHabitStreak, user.id)
        }

        return mappedHabits
    }, [user])

    const fetchRemindersFromDb = useCallback(async (): Promise<Reminder[]> => {
        if (!user) return MOCK_REMINDERS
        try {
            const { reminders: data } = await apiFetch<{ reminders: any[] }>('/api/reminders?limit=100')
            const normalizeRepeat = (raw?: string | null): Reminder['repeat'] => {
                const v = String(raw || 'never').trim().toLowerCase()
                if (v === 'daily' || v === 'every day') return 'daily'
                if (v === 'weekly' || v === 'every week') return 'weekly'
                if (v === 'monthly' || v === 'every month') return 'monthly'
                return 'never'
            }

            return (data || []).map((r: any) => ({
                id: String(r.id),
                title: String(r.title || 'Untitled'),
                date: String(r.day || r.reminder_date || todayStr()).slice(0, 10),
                start_time: String(r.start_time || '08:00 AM'),
                end_time: String(r.end_time || '09:00 AM'),
                all_day: Boolean(r.all_day),
                repeat: normalizeRepeat(r.repeat || r.repeat_mode),
            }))
        } catch (remErr: any) {
            console.warn('[REMINDERS FETCH WARNING]:', remErr?.message || remErr)
            return MOCK_REMINDERS
        }
    }, [user])

    const tasksKey = user ? `tasks:${user.id}` : null
    const habitsKey = user ? `habits:${user.id}` : null
    const remindersKey = user ? `reminders:${user.id}` : null

    const { data: cachedTasks, isLoading: tasksLoading, mutate: mutateTasks } = useData<TaskItem[]>(tasksKey, fetchTasksFromDb)
    const { data: cachedHabits, isLoading: habitsLoading, mutate: mutateHabits } = useData<HabitItem[]>(habitsKey, fetchHabitsFromDb)
    const { data: cachedReminders, mutate: mutateReminders } = useData<Reminder[]>(remindersKey, fetchRemindersFromDb)

    useEffect(() => {
        if (!user) {
            setUseSupabase(false)
            setTasks(MOCK_TASKS)
            setHabits(MOCK_HABITS)
            setReminders(MOCK_REMINDERS)
            setLoading(false)
            return
        }
        setUseSupabase(true)
        if (cachedTasks) setTasks(cachedTasks)
        if (cachedHabits) setHabits(cachedHabits)
        if (cachedReminders) setReminders(cachedReminders)
        setLoading(tasksLoading || habitsLoading)
    }, [user, cachedTasks, cachedHabits, cachedReminders, tasksLoading, habitsLoading])

    const fetchData = useCallback(async () => {
        if (!user) return
        await Promise.all([mutateTasks(), mutateHabits(), mutateReminders()])
    }, [user, mutateTasks, mutateHabits, mutateReminders])

    useEffect(() => {
        const unsub = onDataChanged(['task', 'habit', 'reminder'], () => {
            fetchData()
        })
        const handleFocus = () => fetchData()
        window.addEventListener('focus', handleFocus)
        return () => {
            unsub()
            window.removeEventListener('focus', handleFocus)
        }
    }, [fetchData])

    // ── Midnight Refresh Logic ──
    useEffect(() => {
        const scheduleNextMidnight = () => {
            const now = new Date();
            const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
            const timeUntilMidnight = tomorrow.getTime() - now.getTime();

            // Schedule refresh exactly at midnight
            const timeoutId = setTimeout(() => {

                fetchData();
                scheduleNextMidnight(); // Schedule for next night
            }, timeUntilMidnight + 1000); // Add 1s buffer

            return timeoutId;
        };

        const timeoutId = scheduleNextMidnight();

        // Also check every hour as a safety measure for hibernation/sleep
        const intervalId = setInterval(() => {
            fetchData();
        }, 60 * 60 * 1000);

        return () => {
            clearTimeout(timeoutId);
            clearInterval(intervalId);
        };
    }, [fetchData]);

    // ── Task CRUD ──
    const addTask = async (task: Omit<TaskItem, 'id'>) => {
        if (useSupabase && user) {
            try {
                const taskId = crypto.randomUUID()
                const { task: data } = await apiFetch<{ task: any }>('/api/tasks', {
                    method: 'POST',
                    body: JSON.stringify({
                        id: taskId,
                        title: task.title.trim(),
                        due_date: task.start_date || null,
                        priority: normalizePriority(task.priority),
                        reminder_time: task.reminders ? new Date().toISOString() : null,
                        tags: task.tags.length > 0 ? task.tags : null,
                    }),
                })

                const newTaskItem: TaskItem = {
                    id: data.id,
                    title: data.title,
                    is_completed: false,
                    start_date: data.due_date || '',
                    end_date: data.due_date || '',
                    tags: data.tags || [],
                    priority: normalizePriority(data.priority),
                    reminders: !!data.reminder_time,
                }

                setTasks((prev) => [newTaskItem, ...prev.filter((t) => t.id !== data.id)])
                return
            } catch (err) {
                console.error('Failed to add task:', err)
                setError('Failed to save task. Please try again.')
            }
        }
        // Fallback: local state
        setTasks((prev) => [...prev, { ...task, priority: normalizePriority(task.priority), id: genId() }])
    }

    const updateTask = async (id: string, updates: Partial<TaskItem>) => {
        const applyTaskUpdate = (t: TaskItem): TaskItem => ({
            ...t,
            ...updates,
            ...(updates.priority ? { priority: normalizePriority(updates.priority) } : {}),
        })

        // Local state update
        setTasks((prev) => prev.map((t) => (t.id === id ? applyTaskUpdate(t) : t)))

        if (useSupabase && user) {
            const key = `tasks:${user.id}`
            try {
                await mutate<TaskItem[]>(
                    key,
                    async (current = []) => {
                        const dbUpdates: Record<string, unknown> = { id }
                        if (updates.title !== undefined) dbUpdates.title = updates.title.trim()
                        if (updates.is_completed !== undefined) {
                            dbUpdates.is_completed = updates.is_completed
                            dbUpdates.completed_at = updates.is_completed ? new Date().toISOString() : null
                        }
                        if (updates.priority !== undefined) dbUpdates.priority = normalizePriority(updates.priority)
                        if (updates.tags !== undefined) dbUpdates.tags = updates.tags.length > 0 ? updates.tags : null
                        if (updates.start_date !== undefined) dbUpdates.due_date = updates.start_date || null
                        if (updates.reminders !== undefined) {
                            dbUpdates.reminder_time = updates.reminders ? new Date().toISOString() : null
                        }

                        await apiFetch('/api/tasks', {
                            method: 'PATCH',
                            body: JSON.stringify(dbUpdates),
                        })
                        return current.map((t) => (t.id === id ? applyTaskUpdate(t) : t))
                    },
                    {
                        optimisticData: (current = []) => current.map((t) => (t.id === id ? applyTaskUpdate(t) : t)),
                        rollbackOnError: true,
                        revalidate: false,
                    }
                )

                if (updates.is_completed === true) {
                    awardXP(8, 'Task Completed')
                    emitDataChanged('task')
                }
            } catch (err) {
                console.error('Failed to update task:', err)
                toast.show("Could not save. Check your connection and try again.", 'error')
                setError('Failed to update task.')
            }
        }
    }

    const deleteTask = async (id: string) => {
        const itemToDelete = tasks.find((t) => t.id === id)
        if (!itemToDelete) return

        // Remove immediately
        setTasks((prev) => prev.filter((t) => t.id !== id))

        const executeDelete = async () => {
            pendingDeleteTasks.current.delete(id)
            if (useSupabase) {
                try {
                    await apiFetch(`/api/tasks?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
                    emitDataChanged('task')
                } catch (err) {
                    console.error('Failed to delete task:', err)
                    setError('Failed to delete task.')
                }
            }
        }

        const timeoutId = setTimeout(() => {
            void executeDelete()
        }, 5000)

        pendingDeleteTasks.current.set(id, { item: itemToDelete, timeoutId })

        toast.show(
            'Deleted',
            'info',
            {
                label: 'Undo',
                onClick: () => {
                    const pending = pendingDeleteTasks.current.get(id)
                    if (pending) {
                        clearTimeout(pending.timeoutId)
                        pendingDeleteTasks.current.delete(id)
                        setTasks((prev) => [pending.item, ...prev.filter((t) => t.id !== id)])
                    }
                },
            },
            {
                duration: 5000,
                onClose: () => {
                    const pending = pendingDeleteTasks.current.get(id)
                    if (pending) {
                        clearTimeout(pending.timeoutId)
                        void executeDelete()
                    }
                },
            }
        )
    }

    const reorderTasks = (newOrder: TaskItem[]) => {
        setTasks(newOrder)
        // Position updates for Supabase could be done here but is non-critical
    }

    // ── Habit CRUD ──
    const addHabit = async (habit: Omit<HabitItem, 'id'>) => {
        if (isFreePlan(plan) && habits.length >= FREE_TIER_LIMITS.habits) {
            router.push('/paywall')
            return false
        }

        if (useSupabase && user) {
            try {
                const { habit: data } = await apiFetch<{ habit: any }>('/api/habits', {
                    method: 'POST',
                    body: JSON.stringify({
                        name: habit.name.trim(),
                        frequency: habit.all_days ? 'daily' : 'custom',
                        custom_days: habit.all_days ? null : habit.repeat_days,
                        reminder_time: habit.reminders ? habit.reminder_time : null,
                        position: habits.length,
                        icon: habit.icon || '🎯',
                        color: habit.color || '#3B82F6',
                    }),
                })

                setHabits((prev) => [...prev, {
                    id: data.id,
                    name: data.name,
                    current_streak: 0,
                    completed_today: false,
                    start_date: '',
                    end_date: '',
                    repeat_days: data.custom_days || [0, 1, 2, 3, 4, 5, 6],
                    all_days: data.frequency === 'daily',
                    reminders: !!data.reminder_time,
                    reminder_time: data.reminder_time || '07:00',
                    position: data.position,
                    completedDates: [],
                    created_at: data.created_at || new Date().toISOString(),
                    icon: data.icon || '🎯',
                    color: data.color || '#3B82F6',
                }])
                return true
            } catch (err) {
                console.error('Failed to add habit:', err)
                setError('Failed to save habit. Please try again.')
                return false
            }
        }
        setHabits((prev) => [...prev, { ...habit, id: genId(), icon: habit.icon || '🎯', color: habit.color || '#3B82F6' }])
        return true
    }

    const updateHabit = async (id: string, updates: Partial<HabitItem>) => {
        // Handle habit completion toggle separately
        if (updates.completed_today !== undefined) {
            const habit = habits.find((h) => h.id === id)
            if (!habit) return

            const nextCompleted = updates.completed_today
            const today = todayStr()

            const applyToggle = (h: HabitItem): HabitItem => {
                if (h.id !== id) return h
                const nextCompletedDates = nextCompleted
                    ? Array.from(new Set([...(h.completedDates || []), today]))
                    : (h.completedDates || []).filter((d) => d !== today)
                const { currentStreak: nextStreak, bestStreak } = calculateHabitStreak(
                    { frequency: h.all_days ? 'daily' : 'custom', custom_days: h.repeat_days },
                    nextCompletedDates,
                    today
                )
                return {
                    ...h,
                    completed_today: nextCompleted,
                    current_streak: nextStreak,
                    longest_streak: Math.max(h.longest_streak || 0, nextStreak, bestStreak),
                    completedDates: nextCompletedDates,
                }
            }

            // Local state update
            setHabits((prev) => prev.map((h) => applyToggle(h)))

            if (useSupabase && user) {
                const key = `habits:${user.id}`
                try {
                    await mutate<HabitItem[]>(
                        key,
                        async (current = []) => {
                            const toggledHabit = applyToggle(habit)
                            const nextStreak = toggledHabit.current_streak
                            const nextLongest = Math.max(
                                habit.longest_streak || 0,
                                toggledHabit.longest_streak || 0,
                                nextStreak
                            )

                            if (nextCompleted) {
                                await apiFetch('/api/habits/log', {
                                    method: 'POST',
                                    body: JSON.stringify({ habit_id: id, completed_date: today }),
                                })
                            } else {
                                await apiFetch(
                                    `/api/habits/log?habit_id=${encodeURIComponent(id)}&completed_date=${encodeURIComponent(today)}`,
                                    { method: 'DELETE' }
                                )
                            }

                            await apiFetch('/api/habits', {
                                method: 'PATCH',
                                body: JSON.stringify({
                                    id,
                                    current_streak: nextStreak,
                                    longest_streak: nextLongest,
                                }),
                            })
                            void syncStreakBadges(nextLongest, user.id)
                            return current.map((x) => applyToggle(x))
                        },
                        {
                            optimisticData: (current = []) => current.map((x) => applyToggle(x)),
                            rollbackOnError: true,
                            revalidate: false,
                        }
                    )

                    if (nextCompleted) {
                        awardXP(5, 'Habit Logged')
                    }
                    emitDataChanged('habit')
                } catch (err) {
                    console.error('Failed to toggle habit:', err)
                    toast.show("Could not save. Check your connection and try again.", 'error')
                }
            }
            return
        }

        // General habit field updates
        setHabits((prev) => prev.map((h) => (h.id === id ? { ...h, ...updates } : h)))

        if (useSupabase) {
            try {
                const dbUpdates: Record<string, unknown> = { id }
                if (updates.name !== undefined) dbUpdates.name = updates.name.trim()
                if (updates.all_days !== undefined) dbUpdates.frequency = updates.all_days ? 'daily' : 'custom'
                if (updates.repeat_days !== undefined) dbUpdates.custom_days = updates.repeat_days
                if (updates.reminders !== undefined) {
                    dbUpdates.reminder_time = updates.reminders ? (updates.reminder_time || '07:00') : null
                }
                if (updates.icon !== undefined) dbUpdates.icon = updates.icon
                if (updates.color !== undefined) dbUpdates.color = updates.color

                if (Object.keys(dbUpdates).length > 1) {
                    await apiFetch('/api/habits', {
                        method: 'PATCH',
                        body: JSON.stringify(dbUpdates),
                    })
                }
            } catch (err) {
                console.error('Failed to update habit:', err)
                setError('Failed to update habit.')
            }
        }
    }

    const deleteHabit = async (id: string) => {
        const itemToDelete = habits.find((h) => h.id === id)
        if (!itemToDelete) return

        // Remove immediately
        setHabits((prev) => prev.filter((h) => h.id !== id))

        const executeDelete = async () => {
            pendingDeleteHabits.current.delete(id)
            if (useSupabase) {
                try {
                    await apiFetch(`/api/habits?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
                    emitDataChanged('habit')
                } catch (err) {
                    console.error('Failed to delete habit:', err)
                    setError('Failed to delete habit.')
                }
            }
        }

        const timeoutId = setTimeout(() => {
            void executeDelete()
        }, 5000)

        pendingDeleteHabits.current.set(id, { item: itemToDelete, timeoutId })

        toast.show(
            'Deleted',
            'info',
            {
                label: 'Undo',
                onClick: () => {
                    const pending = pendingDeleteHabits.current.get(id)
                    if (pending) {
                        clearTimeout(pending.timeoutId)
                        pendingDeleteHabits.current.delete(id)
                        setHabits((prev) => [pending.item, ...prev.filter((h) => h.id !== id)])
                    }
                },
            },
            {
                duration: 5000,
                onClose: () => {
                    const pending = pendingDeleteHabits.current.get(id)
                    if (pending) {
                        clearTimeout(pending.timeoutId)
                        void executeDelete()
                    }
                },
            }
        )
    }

    // ── Reminders (persisted to Supabase `reminders` table) ──
    const addReminder = async (reminder: Omit<Reminder, 'id'>) => {
        const tempId = genId()
        const optimistic: Reminder = { ...reminder, id: tempId }
        setReminders((prev) => [...prev, optimistic])

        if (useSupabase && user) {
            try {
                const repeatCap = reminder.repeat
                    ? reminder.repeat.charAt(0).toUpperCase() + reminder.repeat.slice(1)
                    : 'Never'
                const { reminder: data } = await apiFetch<{ reminder: any }>('/api/reminders', {
                    method: 'POST',
                    body: JSON.stringify({
                        title: reminder.title.trim(),
                        day: reminder.date,
                        reminder_date: reminder.date,
                        start_time: reminder.start_time || '08:00 AM',
                        end_time: reminder.end_time || '09:00 AM',
                        all_day: Boolean(reminder.all_day),
                        repeat: repeatCap,
                        repeat_mode: repeatCap,
                    }),
                })

                if (data) {
                    setReminders((prev) =>
                        prev.map((r) => (r.id === tempId ? { ...optimistic, id: String(data.id) } : r))
                    )
                    void mutateReminders()
                    emitDataChanged('reminder')
                }
            } catch (err) {
                console.error('Failed to add reminder:', err)
            }
        }
    }

    const updateReminder = async (id: string, updates: Partial<Reminder>) => {
        setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)))
        if (useSupabase && user) {
            try {
                const dbUpdates: Record<string, any> = { id }
                if (updates.title !== undefined) dbUpdates.title = updates.title.trim()
                if (updates.date !== undefined) {
                    dbUpdates.day = updates.date
                    dbUpdates.reminder_date = updates.date
                }
                if (updates.start_time !== undefined) dbUpdates.start_time = updates.start_time
                if (updates.end_time !== undefined) dbUpdates.end_time = updates.end_time
                if (updates.all_day !== undefined) dbUpdates.all_day = updates.all_day
                if (updates.repeat !== undefined) {
                    const rep = updates.repeat.charAt(0).toUpperCase() + updates.repeat.slice(1)
                    dbUpdates.repeat = rep
                    dbUpdates.repeat_mode = rep
                }
                await apiFetch('/api/reminders', {
                    method: 'PATCH',
                    body: JSON.stringify(dbUpdates),
                })
                void mutateReminders()
                emitDataChanged('reminder')
            } catch (err) {
                console.error('Failed to update reminder:', err)
            }
        }
    }

    const deleteReminder = (id: string) => {
        const itemToDelete = reminders.find((r) => r.id === id)
        if (!itemToDelete) return

        // Remove immediately
        setReminders((prev) => prev.filter((r) => r.id !== id))

        const executeDelete = async () => {
            pendingDeleteReminders.current.delete(id)
            if (useSupabase && user) {
                try {
                    await apiFetch(`/api/reminders?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
                    void mutateReminders()
                    emitDataChanged('reminder')
                } catch (err) {
                    console.error('Failed to delete reminder:', err)
                }
            }
        }

        const timeoutId = setTimeout(() => {
            executeDelete()
        }, 5000)

        pendingDeleteReminders.current.set(id, { item: itemToDelete, timeoutId })

        toast.show(
            'Deleted',
            'info',
            {
                label: 'Undo',
                onClick: () => {
                    const pending = pendingDeleteReminders.current.get(id)
                    if (pending) {
                        clearTimeout(pending.timeoutId)
                        pendingDeleteReminders.current.delete(id)
                        setReminders((prev) => [pending.item, ...prev.filter((r) => r.id !== id)])
                    }
                },
            },
            {
                duration: 5000,
                onClose: () => {
                    const pending = pendingDeleteReminders.current.get(id)
                    if (pending) {
                        clearTimeout(pending.timeoutId)
                        executeDelete()
                    }
                },
            }
        )
    }

    const getRemindersForDate = (dateStr: string) => {
        const queryDate = new Date(dateStr + 'T00:00:00')
        return reminders.filter((r) => {
            const reminderDate = new Date(r.date + 'T00:00:00')
            if (queryDate < reminderDate) return false

            if (r.repeat === 'never') return r.date === dateStr
            if (r.repeat === 'daily') return true
            if (r.repeat === 'weekly') {
                const diffTime = queryDate.getTime() - reminderDate.getTime()
                const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24))
                return diffDays % 7 === 0
            }
            if (r.repeat === 'monthly') {
                return queryDate.getDate() === reminderDate.getDate()
            }
            return false
        })
    }

    const getTodayEventCount = () => {
        return getRemindersForDate(todayStr()).length
    }

    const refreshData = async () => {
        await fetchData()
    }

    return (
        <PlanContext.Provider
            value={{
                tasks, habits, reminders, loading, error,
                addTask, updateTask, deleteTask, reorderTasks,
                addHabit, updateHabit, deleteHabit,
                addReminder, updateReminder, deleteReminder,
                getRemindersForDate, getTodayEventCount,
                refreshData,
            }}
        >
            {children}
        </PlanContext.Provider>
    )
}

export function usePlan() {
    const ctx = useContext(PlanContext)
    if (!ctx) throw new Error('usePlan must be used within a PlanProvider')
    return ctx
}
