'use client'

import { useState, useEffect, useRef, Suspense, useCallback } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { useTranslation } from 'react-i18next'
import { createClient } from '@/lib/supabase'
import { apiFetch } from '@/lib/api/client'
import { useAuth } from '@/context/AuthContext'
import { localDateStr } from '@/lib/utils/date'
import { Maximize2, Minimize2, Pause, Play, Square, ArrowLeft } from 'lucide-react'
import { Ring } from '@/components/mobile/ui'
import {
    unlockFocusChimeAudio,
    playFocusCompleteChime,
    playBreakCompleteChime,
} from '@/lib/focus/focusChime'

import { useIsDesktop } from '@/hooks/useIsDesktop'

function useNow(ms = 250) {
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), ms)
        return () => clearInterval(t)
    }, [ms])
    return now
}

function MobileTimerDisplay({
    endsAt,
    isActive,
    pausedTimeLeft,
    dialSize,
    isLandscape,
    phaseTotalSeconds,
    onExpire,
}: {
    endsAt: number | null
    isActive: boolean
    pausedTimeLeft: number
    dialSize: number
    isLandscape: boolean
    phaseTotalSeconds: number
    onExpire: () => void
}) {
    const now = useNow(250)
    const leftMs = isActive && endsAt ? Math.max(0, endsAt - now) : pausedTimeLeft * 1000
    const leftSecs = Math.max(0, Math.ceil(leftMs / 1000))
    const mm = String(Math.floor(leftMs / 60000)).padStart(2, '0')
    const ss = String(Math.floor((leftMs % 60000) / 1000)).padStart(2, '0')

    useEffect(() => {
        if (isActive) {
            document.title = `${mm}:${ss} · Focus`
        }
    }, [isActive, mm, ss])

    const hasExpiredRef = useRef(false)
    useEffect(() => {
        if (!isActive) {
            hasExpiredRef.current = false
        }
    }, [isActive])

    useEffect(() => {
        if (isActive && endsAt && now >= endsAt && !hasExpiredRef.current) {
            hasExpiredRef.current = true
            onExpire()
        }
    }, [isActive, endsAt, now, onExpire])

    const progress = phaseTotalSeconds > 0 ? (phaseTotalSeconds - leftSecs) / phaseTotalSeconds : 0

    // Display only: ring is 280 in portrait (spec 10.3); digits scale with it.
    const ringSize = isLandscape ? dialSize : Math.min(dialSize, 280)
    const digitSize = Math.min(isLandscape ? 104 : 80, Math.round(ringSize * (isLandscape ? 0.4 : 0.285)))

    return (
        <Ring size={ringSize} stroke={6} progress={progress} gradient="line" glow label={`${mm} minutes ${ss} seconds left`}>
            <div
                className="m-timer text-ink whitespace-nowrap"
                style={{ fontSize: digitSize, lineHeight: 1.05 }}
            >
                {mm}:{ss}
            </div>
        </Ring>
    )
}

function TimerContent() {
    const searchParams = useSearchParams()
    const { t } = useTranslation()
    const router = useRouter()
    const isDesktop = useIsDesktop()
    const supabase = createClient()
    const { user } = useAuth()

    useEffect(() => {
        if (isDesktop === true) {
            router.replace('/focus')
        }
    }, [isDesktop, router])

    const focusMins = parseInt(searchParams.get('focus') || '25', 10)
    const breakMins = parseInt(searchParams.get('break') || '5', 10)
    const totalSets = parseInt(searchParams.get('sets') || '4', 10)

    const [mode, setMode] = useState<'FOCUS' | 'BREAK' | 'DONE'>('FOCUS')
    const [currentSet, setCurrentSet] = useState(1)
    const [isActive, setIsActive] = useState(true)
    const [isFullscreen, setIsFullscreen] = useState(false)

    // Store endsAt timestamp in state so page does not re-render every second
    const [endsAt, setEndsAt] = useState<number | null>(() => Date.now() + focusMins * 60 * 1000)
    const [pausedTimeLeft, setPausedTimeLeft] = useState(focusMins * 60)

    // Reset document.title when timer stops or component unmounts
    useEffect(() => {
        if (!isActive) {
            document.title = 'Focalyst · Plan, focus and build habits'
        }
        return () => {
            document.title = 'Focalyst · Plan, focus and build habits'
        }
    }, [isActive])

    // Window dimensions for landscape / desk-clock mode
    const [dimensions, setDimensions] = useState({ width: 400, height: 800 })

    const wakeLock = useRef<WakeLockSentinel | null>(null)
    const lastSavedElapsedSecsRef = useRef(0)
    const completedRef = useRef(false)

    // Track window dimensions
    useEffect(() => {
        const updateDims = () => {
            setDimensions({
                width: window.innerWidth,
                height: window.innerHeight,
            })
        }
        updateDims()
        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => updateDims())
            ro.observe(document.documentElement)
            return () => ro.disconnect()
        } else {
            window.addEventListener('resize', updateDims)
            return () => window.removeEventListener('resize', updateDims)
        }
    }, [])

    const isLandscape = dimensions.width > dimensions.height

    // Screen WakeLock API
    useEffect(() => {
        const requestWakeLock = async () => {
            if ('wakeLock' in navigator) {
                try {
                    wakeLock.current = await navigator.wakeLock.request('screen')
                } catch (err) {
                    console.error('WakeLock API unsupported or failed:', err)
                }
            }
        }
        requestWakeLock()
        return () => {
            if (wakeLock.current) wakeLock.current.release()
        }
    }, [])



    // Resilient incremental save to Azure PostgreSQL
    const recordFocusActivityToSupabase = useCallback(async (focusMinsToAdd: number, breakMinsToAdd: number) => {
        if (!user || (focusMinsToAdd <= 0 && breakMinsToAdd <= 0)) return
        const dateStr = localDateStr()

        try {
            const clampedFocus = Math.max(0, Math.min(1440, Math.round(focusMinsToAdd)))
            const clampedBreak = Math.max(0, Math.min(480, Math.round(breakMinsToAdd)))
            await apiFetch('/api/focus-sessions', {
                method: 'POST',
                body: JSON.stringify({
                    focus_minutes: clampedFocus,
                    break_minutes: clampedBreak,
                    sets_planned: Math.max(0, Math.min(100, Math.round(totalSets))),
                    sets_completed: Math.max(0, Math.min(100, Math.round(currentSet))),
                    started_at: new Date(Date.now() - (clampedFocus + clampedBreak) * 60000).toISOString(),
                    completed_at: new Date().toISOString(),
                    was_completed: clampedFocus > 0,
                    local_date: dateStr,
                }),
            })

            // Notify Insights and other views
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('focalyst:focus-updated'))
            }
        } catch (err) {
            console.error('Error recording focus activity:', err)
        }
    }, [supabase, user, totalSets, currentSet])

    // Save partial elapsed time when leaving or ending
    const savePartialElapsedTime = useCallback(async () => {
        const phaseTotalSeconds = (mode === 'FOCUS' ? focusMins : breakMins) * 60
        const currentRemaining = endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : pausedTimeLeft
        const totalElapsedSecs = Math.max(0, phaseTotalSeconds - currentRemaining)
        const unsavedSecs = Math.max(0, totalElapsedSecs - lastSavedElapsedSecsRef.current)
        const unsavedMins = Math.floor(unsavedSecs / 60)

        if (unsavedMins >= 1) {
            lastSavedElapsedSecsRef.current += unsavedMins * 60
            if (mode === 'FOCUS') {
                await recordFocusActivityToSupabase(unsavedMins, 0)
            } else if (mode === 'BREAK') {
                await recordFocusActivityToSupabase(0, unsavedMins)
            }
        }
    }, [mode, focusMins, breakMins, endsAt, pausedTimeLeft, recordFocusActivityToSupabase])

    // Session completion handler
    const handleSessionCompletion = useCallback(async () => {
        if (completedRef.current) return
        completedRef.current = true

        setIsActive(false)
        setEndsAt(null)
        setPausedTimeLeft(0)

        // Save last completed focus set
        await recordFocusActivityToSupabase(focusMins, 0)

        if (wakeLock.current) {
            try {
                await wakeLock.current.release()
                wakeLock.current = null
            } catch {}
        }

        router.push('/focus?completed=true')
    }, [focusMins, recordFocusActivityToSupabase, router])

    // Handle end of single phase
    const handleTimeUp = useCallback(async () => {
        if (mode === 'FOCUS') {
            playFocusCompleteChime()
            // Save this completed focus set incrementally
            await recordFocusActivityToSupabase(focusMins, 0)
            lastSavedElapsedSecsRef.current = 0

            if (currentSet < totalSets) {
                setMode('BREAK')
                setPausedTimeLeft(breakMins * 60)
                setEndsAt(Date.now() + breakMins * 60 * 1000)
            } else {
                handleSessionCompletion()
            }
        } else if (mode === 'BREAK') {
            playBreakCompleteChime()
            // Save this completed break set incrementally
            await recordFocusActivityToSupabase(0, breakMins)
            lastSavedElapsedSecsRef.current = 0

            setMode('FOCUS')
            setCurrentSet((s) => s + 1)
            setPausedTimeLeft(focusMins * 60)
            setEndsAt(Date.now() + focusMins * 60 * 1000)
        }
    }, [mode, currentSet, totalSets, breakMins, focusMins, recordFocusActivityToSupabase, handleSessionCompletion])

    // Exit & End button action with partial save
    const handleEndSession = async () => {
        await savePartialElapsedTime()
        router.push('/focus')
    }

    const togglePauseResume = () => {
        if (isActive) {
            // Pausing
            if (endsAt) {
                const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
                setPausedTimeLeft(remaining)
            }
            setEndsAt(null)
            setIsActive(false)
        } else {
            // Resuming
            unlockFocusChimeAudio()
            const now = Date.now()
            setEndsAt(now + pausedTimeLeft * 1000)
            setIsActive(true)
        }
    }

    const toggleFullscreen = () => {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen?.().catch(() => {})
            setIsFullscreen(true)
        } else {
            document.exitFullscreen?.().catch(() => {})
            setIsFullscreen(false)
        }
    }

    const totalPhaseSecs = (mode === 'FOCUS' ? focusMins : breakMins) * 60

    // Dial sizes
    const dialSize = isLandscape
        ? Math.max(195, Math.min(dimensions.height - 135, 235))
        : Math.min(dimensions.width * 0.84, 330)

    if (isDesktop === true) {
        return null
    }

    const isBreak = mode === 'BREAK'

    return (
        <div className={`relative overflow-hidden min-h-[calc(100dvh-152px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] text-ink flex flex-col items-center justify-between select-none ${
            isLandscape ? 'py-2 px-6' : 'px-5 pt-1 pb-4'
        }`}>
            {/* Breathing glow behind the ring (off under reduced motion) */}
            <div aria-hidden className={`m-timer-glow ${isBreak ? 'is-break' : ''}`} />

            {/* Top Bar */}
            <div className="relative w-full max-w-xl flex items-center justify-between gap-2">
                <button
                    onClick={handleEndSession}
                    className="m-icon-btn m-press"
                    aria-label="Back to focus"
                >
                    <ArrowLeft size={20} strokeWidth={1.75} aria-hidden />
                </button>

                <div className="flex items-center gap-2 min-w-0">
                    <span className={`inline-flex items-center gap-2 px-3.5 rounded-full m-glass !rounded-full text-ink ${isLandscape ? 'h-7 m-caption' : 'h-8 m-subhead'}`}>
                        <span aria-hidden className={`w-2 h-2 rounded-full ${isBreak ? 'bg-[var(--m-brand-100)]' : 'bg-[var(--m-brand-400)]'}`} />
                        {mode === 'FOCUS' ? t('focus.focusTime') : t('focus.breakTime')}
                    </span>
                    <span className={`text-ink-2 m-num whitespace-nowrap ${isLandscape ? 'm-caption' : 'm-footnote'}`}>
                        {t('focus.setOf', { current: currentSet, total: totalSets })}
                    </span>
                </div>

                <button
                    onClick={toggleFullscreen}
                    className="m-icon-btn m-press"
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen desk-clock'}
                    title={isFullscreen ? 'Exit fullscreen' : 'Desk clock'}
                >
                    {isFullscreen ? <Minimize2 size={20} strokeWidth={1.75} aria-hidden /> : <Maximize2 size={20} strokeWidth={1.75} aria-hidden />}
                </button>
            </div>

            {/* Center Dial & Giant Digits - isolated in MobileTimerDisplay */}
            <div className="relative my-auto flex flex-col items-center justify-center py-4">
                <MobileTimerDisplay
                    endsAt={endsAt}
                    isActive={isActive}
                    pausedTimeLeft={pausedTimeLeft}
                    dialSize={dialSize}
                    isLandscape={isLandscape}
                    phaseTotalSeconds={totalPhaseSecs}
                    onExpire={handleTimeUp}
                />
            </div>

            {/* Bottom Controls */}
            <div className={`relative w-full max-w-sm grid grid-cols-2 gap-3 ${isLandscape ? 'pb-1' : ''}`}>
                {/* Pause / Resume Button */}
                <button
                    onClick={togglePauseResume}
                    className={`m-btn m-press w-full ${isLandscape ? '!h-10' : '!h-14'} ${isActive ? 'm-btn-secondary' : 'm-btn-primary'}`}
                >
                    {isActive ? <Pause size={18} strokeWidth={2} aria-hidden /> : <Play size={18} strokeWidth={2} className="fill-current" aria-hidden />}
                    <span>{isActive ? t('focus.pause') : t('focus.resume')}</span>
                </button>

                {/* End / Reset Session Button */}
                <button
                    onClick={handleEndSession}
                    className={`m-btn m-btn-danger m-press w-full ${isLandscape ? '!h-10' : '!h-14'}`}
                >
                    <Square size={16} strokeWidth={2} className="fill-current" aria-hidden />
                    <span>End</span>
                </button>
            </div>
        </div>
    )
}

export default function PomodoroTimerWrapper() {
    const { t } = useTranslation()
    return (
        <Suspense fallback={<div className="min-h-screen bg-[#0B1021] flex items-center justify-center text-white">{t('focus.loadingTimer')}</div>}>
            <TimerContent />
        </Suspense>
    )
}
