-- Reconcile post-Dec 13 (2026-12-14+) daily_focus_activity from pomodoro_sessions.
-- Preserves all pre-Dec 14 historical rows (date < '2026-12-14') untouched.
-- Uses separated-phase contract:
--   focus_time_minutes = SUM(focus_minutes) where focus_minutes > 0
--   break_time_minutes = SUM(break_minutes) where focus_minutes = 0 AND break_minutes > 0

BEGIN;

WITH agg AS (
  SELECT
    user_id,
    (completed_at AT TIME ZONE 'Asia/Kolkata')::date AS activity_date,
    COALESCE(SUM(CASE WHEN focus_minutes > 0 THEN focus_minutes ELSE 0 END), 0)::int AS focus_mins,
    COALESCE(SUM(CASE WHEN focus_minutes = 0 AND break_minutes > 0 THEN break_minutes ELSE 0 END), 0)::int AS break_mins
  FROM public.pomodoro_sessions
  WHERE completed_at >= '2026-12-14T00:00:00Z'
  GROUP BY user_id, (completed_at AT TIME ZONE 'Asia/Kolkata')::date
  HAVING COALESCE(SUM(CASE WHEN focus_minutes > 0 THEN focus_minutes ELSE 0 END), 0) > 0
      OR COALESCE(SUM(CASE WHEN focus_minutes = 0 AND break_minutes > 0 THEN break_minutes ELSE 0 END), 0) > 0
)
INSERT INTO public.daily_focus_activity (
  id,
  user_id,
  date,
  focus_time_minutes,
  break_time_minutes,
  created_at,
  updated_at
)
SELECT
  gen_random_uuid(),
  agg.user_id,
  agg.activity_date,
  agg.focus_mins,
  agg.break_mins,
  now(),
  now()
FROM agg
ON CONFLICT (user_id, date) DO UPDATE SET
  focus_time_minutes = EXCLUDED.focus_time_minutes,
  break_time_minutes = EXCLUDED.break_time_minutes,
  updated_at = now();

COMMIT;
