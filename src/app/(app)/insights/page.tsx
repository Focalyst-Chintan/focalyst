'use client'

import { useEffect, useState, useCallback } from 'react'
import { apiFetch } from '@/lib/api/client'
import { useAuth } from '@/context/AuthContext'
import { TasksCompletedCard } from '@/components/insights/TasksCompletedCard'
import { ClientFocusInsights } from '@/components/insights/ClientFocusInsights'
import { HabitWeekCard } from '@/components/mobile/insights/HabitWeek'
import { CurrentStreaksList } from '@/components/insights/CurrentStreaksList'
import { AISummaryCard } from '@/components/insights/AISummaryCard'
import { InsightsLevelWrapper } from '@/components/insights/InsightsLevelWrapper'
import { getStartAndEndOfWeek, calculateProductivityScore } from '@/lib/utils/insights'
import { localDateStr } from '@/lib/utils/date'
import WeeklyReportView from '@/components/insights/WeeklyReportView'
import InsightsHeader from '@/components/insights/InsightsHeader'
import HabitGroupLeaderboardSection from '@/components/insights/HabitGroupLeaderboardSection'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { Skeleton } from '@/components/desktop/ui/Skeleton'
import dynamic from 'next/dynamic'
import { StartingReportCard } from '@/components/onboarding/StartingReportCard'

const DesktopInsightsView = dynamic(
  () => import('@/components/desktop/insights/DesktopInsightsView'),
  {
    ssr: false,
    loading: () => (
      <div className="p-6">
        <Skeleton className="h-[calc(100vh-140px)] w-full rounded-[20px]" />
      </div>
    ),
  }
)

interface WebInsightsSummaryResponse {
  user: {
    plan: string
    plan_expires_at: string | null
    total_xp: number
    current_level: number
    current_title: string
  }
  focus: {
    totalMinutes: number
    isoThisWeekMinutes: number
    isoPrevWeekMinutes: number
  }
  tasks: {
    todayCompleted: number
    todayTotal: number
  }
  habits: {
    activeCount: number
    items: Array<{
      id: string
      name: string
      icon: string | null
      current_streak: number
      color: string | null
    }>
  }
}

export default function InsightsPage() {
    const isDesktop = useIsDesktop()
    const { user } = useAuth()

    const [loading, setLoading] = useState(true)
    const [userPlan, setUserPlan] = useState<'free' | 'pro'>('free')
    const [isPaid, setIsPaid] = useState(false)
    const [completedTasks, setCompletedTasks] = useState(0)
    const [totalTasks, setTotalTasks] = useState(0)
    const [, setTotalFocusMinutes] = useState(0)
    const [productivityScore, setProductivityScore] = useState(0)
    const [habitsData, setHabitsData] = useState<any[]>([])
    const [formattedDate, setFormattedDate] = useState('')
    const [totalXP, setTotalXP] = useState(0)

    const fetchInsights = useCallback(async () => {
        if (!user) return
        const today = new Date()
        setFormattedDate(today.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))

        const todayStr = localDateStr(today)
        const { startOfWeek } = getStartAndEndOfWeek(today)
        const weekStartStr = localDateStr(startOfWeek)
        const monthStartStr = `${todayStr.slice(0, 7)}-01`
        const tzOffsetMinutes = today.getTimezoneOffset()

        try {
            const summary = await apiFetch<WebInsightsSummaryResponse>(
                `/api/insights?today=${encodeURIComponent(todayStr)}&weekStart=${encodeURIComponent(weekStartStr)}&monthStart=${encodeURIComponent(monthStartStr)}&tzOffsetMinutes=${encodeURIComponent(String(tzOffsetMinutes))}`
            )

            const rawPlan = summary.user?.plan || 'free'
            const expiresAt = summary.user?.plan_expires_at
            const paid =
                rawPlan !== 'free' &&
                (!expiresAt || new Date(expiresAt).getTime() > Date.now())

            setIsPaid(paid)
            setUserPlan(paid ? 'pro' : 'free')
            setTotalXP(summary.user?.total_xp || 0)

            const completed = summary.tasks?.todayCompleted || 0
            const total = summary.tasks?.todayTotal || 0
            setCompletedTasks(completed)
            setTotalTasks(total)

            const currentFocusMinutes = summary.focus?.isoThisWeekMinutes || 0
            const prevFocusMinutes = summary.focus?.isoPrevWeekMinutes || 0
            setTotalFocusMinutes(currentFocusMinutes + prevFocusMinutes)

            const habits = summary.habits?.items || []
            setHabitsData(habits)

            const activeHabitsCount = habits.length
            const totalStreaksSum = habits.reduce(
                (acc: number, habit: any) => acc + (Number(habit.current_streak) || 0),
                0
            )

            const score = calculateProductivityScore(
                completed,
                total,
                totalStreaksSum,
                activeHabitsCount,
                currentFocusMinutes,
                prevFocusMinutes
            )
            setProductivityScore(score)
        } catch (err) {
            console.error('[InsightsPage] Failed to fetch Azure insights summary:', err)
        } finally {
            setLoading(false)
        }
    }, [user])

    useEffect(() => {
        fetchInsights()

        const handleFocusUpdated = () => fetchInsights()
        const handleHabitUpdated = () => fetchInsights()

        window.addEventListener('focalyst:focus-updated', handleFocusUpdated)
        window.addEventListener('focalyst:habit-updated', handleHabitUpdated)

        return () => {
            window.removeEventListener('focalyst:focus-updated', handleFocusUpdated)
            window.removeEventListener('focalyst:habit-updated', handleHabitUpdated)
        }
    }, [fetchInsights])

    if (isDesktop === null) {
        return (
            <div className="p-6">
                <Skeleton className="h-[calc(100vh-140px)] w-full rounded-[20px]" />
            </div>
        )
    }

    if (isDesktop) {
        return (
            <>
                <DesktopInsightsView />
                <StartingReportCard className="mx-auto -mt-10 mb-16 max-w-[1280px]" />
            </>
        )
    }

    if (loading) {
        return (
            <div className="px-5 pt-2 space-y-3" aria-hidden>
                <div className="m-skel h-9 w-40 !rounded-xl" />
                <div className="m-skel h-[300px] w-full !rounded-[32px] mt-5" />
                <div className="m-skel h-[104px] w-full" />
                <div className="grid grid-cols-2 gap-3">
                    <div className="m-skel h-[132px]" />
                    <div className="m-skel h-[132px]" />
                </div>
            </div>
        )
    }

    // Display only: longest current habit streak, for the this-week strip's chip
    const bestStreak = habitsData.reduce((max: number, h: { current_streak?: number }) => Math.max(max, h.current_streak || 0), 0)

    return (
        <div className="px-5 pt-2 w-full max-w-[800px] mx-auto overflow-x-hidden space-y-5">
            <InsightsHeader formattedDate={formattedDate} />

            <InsightsLevelWrapper totalXP={totalXP} />

            <div className="space-y-3">
                <TasksCompletedCard completed={completedTasks} total={totalTasks} />
                <ClientFocusInsights isPaid={isPaid} productivityScore={productivityScore}>
                    <HabitWeekCard bestStreak={bestStreak} />
                </ClientFocusInsights>
            </div>

            <CurrentStreaksList habits={habitsData} />

            {/* Habit Group Leaderboard Section */}
            <HabitGroupLeaderboardSection
                activeHabits={habitsData}
                userId={user?.id}
                onRefreshInsights={fetchInsights}
            />

            {isPaid && <AISummaryCard />}

            {/* Weekly Productivity Report — fetches data client-side from the API */}
            <WeeklyReportView userPlan={userPlan} />

            <StartingReportCard />
        </div>
    )
}
