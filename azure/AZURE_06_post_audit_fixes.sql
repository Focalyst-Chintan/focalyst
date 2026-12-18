-- ============================================================
-- Azure PostgreSQL Post-Audit Hardening & Constraints
-- Target: focalyst-db-prod-02 (Idempotent — safe to re-run)
-- ============================================================

BEGIN;

-- 1. Deduplicate public.habit_logs on (habit_id, completed_date)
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

-- Ensure UNIQUE (habit_id, completed_date) constraint exists for ON CONFLICT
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

-- 2. Deduplicate public.habit_group_members on (user_id) and ensure UNIQUE (user_id)
WITH ranked_members AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_id
      ORDER BY joined_at DESC, id ASC
    ) AS rn
  FROM public.habit_group_members
)
DELETE FROM public.habit_group_members m
USING ranked_members r
WHERE m.id = r.id
  AND r.rn > 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'habit_group_members'
       AND c.contype = 'u'
       AND pg_get_constraintdef(c.oid) LIKE '%(user_id)%'
  ) THEN
    ALTER TABLE public.habit_group_members
      ADD CONSTRAINT habit_group_members_user_id_key
      UNIQUE (user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_habit_group_members_group
  ON public.habit_group_members (group_id);

-- 3. Ensure public.daily_focus_activity has UNIQUE (user_id, date) for ON CONFLICT
WITH ranked_focus AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_id, date
      ORDER BY updated_at DESC, created_at DESC, id ASC
    ) AS rn
  FROM public.daily_focus_activity
)
DELETE FROM public.daily_focus_activity d
USING ranked_focus r
WHERE d.id = r.id
  AND r.rn > 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'daily_focus_activity'
       AND c.contype = 'u'
       AND pg_get_constraintdef(c.oid) LIKE '%(user_id, date)%'
  ) THEN
    ALTER TABLE public.daily_focus_activity
      ADD CONSTRAINT daily_focus_activity_user_id_date_key
      UNIQUE (user_id, date);
  END IF;
END $$;

-- 4. Ensure public.notes has is_pinned and all required columns/indexes
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_pinned boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_favourite boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_favorite boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS folder text;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS note_type text DEFAULT 'text';
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS transcript text;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS duration_seconds integer DEFAULT 0;
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS source varchar DEFAULT 'web';
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS type text DEFAULT 'note';
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS audio_url text;

CREATE INDEX IF NOT EXISTS idx_notes_user_active_updated
  ON public.notes (user_id, is_deleted, updated_at DESC);

-- 5. Ensure public.users, public.xp_logs, and public.subscriptions columns/indexes
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS total_xp integer DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS current_level integer DEFAULT 1;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS plan text DEFAULT 'free';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS plan_expires_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS billing_provider text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS polar_customer_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_xp_logs_idempotency_key
  ON public.xp_logs (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DO $$
BEGIN
  IF to_regclass('public.subscriptions') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status
      ON public.subscriptions (user_id, status);
  END IF;
END $$;

-- 6. Ensure composite index for fast open task fetching in Plan & Focus
CREATE INDEX IF NOT EXISTS idx_tasks_user_open_order
  ON public.tasks (user_id, is_completed, position ASC, created_at DESC);

COMMIT;
