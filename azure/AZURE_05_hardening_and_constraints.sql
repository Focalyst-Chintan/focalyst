-- ============================================================
-- Azure PostgreSQL Phase 1 Hardening & Constraints
-- Target: focalyst-db-prod-02 (Idempotent — safe to re-run)
-- ============================================================

BEGIN;

-- 1. Deduplicate any existing (habit_id, completed_date) rows in public.habit_logs
--    keeping the earliest created_at (tie-broken by id) before adding UNIQUE constraint.
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY habit_id, completed_date
      ORDER BY created_at ASC, id ASC
    ) AS rn
  FROM public.habit_logs
)
DELETE FROM public.habit_logs h
USING ranked r
WHERE h.id = r.id
  AND r.rn > 1;

-- 2. Idempotently add UNIQUE (habit_id, completed_date) constraint on public.habit_logs
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'habit_logs'
       AND c.contype = 'u'
       AND pg_get_constraintdef(c.oid) LIKE '%(habit_id, completed_date)%'
  ) THEN
    ALTER TABLE public.habit_logs
      ADD CONSTRAINT habit_logs_habit_id_completed_date_key
      UNIQUE (habit_id, completed_date);
  END IF;
END $$;

-- 3. Idempotently verify all expected columns exist across core tables
-- public.tasks
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS due_time time without time zone;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS priority text DEFAULT 'medium';
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS is_flagged boolean DEFAULT false;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS is_completed boolean DEFAULT false;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS reminder_time timestamptz;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS tags text[];
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS position integer DEFAULT 0;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS start_time time without time zone;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS end_time time without time zone;

-- public.habits
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS icon text;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS frequency text DEFAULT 'daily';
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS custom_days integer[];
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS reminder_time time without time zone;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS current_streak integer DEFAULT 0;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS longest_streak integer DEFAULT 0;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS position integer DEFAULT 0;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS color text DEFAULT '#3B82F6';
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS end_date date;
ALTER TABLE public.habits ADD COLUMN IF NOT EXISTS duration_minutes integer DEFAULT 30;

-- public.reminders
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS all_day boolean NOT NULL DEFAULT false;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS start_time text NOT NULL DEFAULT '08:00 AM';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS end_time text;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS repeat text DEFAULT 'Never';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS day text;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS reminder_date date;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS repeat_mode text DEFAULT 'Never';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS custom_frequency text;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS custom_every integer;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS custom_unit text;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS timezone text DEFAULT 'Asia/Kolkata';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS color text DEFAULT '#2B6BFF';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS tag text DEFAULT 'Personal';
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS is_completed boolean DEFAULT false;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS is_starred boolean DEFAULT false;
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS description text;

-- public.pomodoro_sessions
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS task_id uuid;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS focus_minutes integer DEFAULT 25;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS break_minutes integer DEFAULT 5;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS sets_planned integer DEFAULT 4;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS sets_completed integer DEFAULT 0;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS was_completed boolean DEFAULT true;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE public.pomodoro_sessions ADD COLUMN IF NOT EXISTS completed_at timestamptz DEFAULT now();

-- public.countdowns
ALTER TABLE public.countdowns ADD COLUMN IF NOT EXISTS icon text;
ALTER TABLE public.countdowns ADD COLUMN IF NOT EXISTS color text DEFAULT '#FF751F';
ALTER TABLE public.countdowns ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;

-- public.notes
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS content text;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS content_text text;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS tags text[];
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_favourite boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_favorite boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS folder text;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS note_type text DEFAULT 'text';
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS transcript text;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS duration_seconds integer DEFAULT 0;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS source varchar DEFAULT 'native_ios';
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS type text DEFAULT 'note';
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS audio_url text;

COMMIT;
