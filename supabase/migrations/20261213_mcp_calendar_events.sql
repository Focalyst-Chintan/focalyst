-- ============================================================
-- Migration: Additive-Only MCP Calendar Events / Reminders Support
-- Matches live Supabase schema:
--   - public.mcp_tool_costs (tool, label, cost, is_write, sort)
--   - public.mcp_claim_call(uuid, text)
--   - public.mcp_user_tz(uuid)
--   - public.reminders (with existing RLS policies untouched)
-- ============================================================

BEGIN;

-- 1. Register tool costs idempotently in public.mcp_tool_costs
INSERT INTO public.mcp_tool_costs (tool, label, cost, is_write, sort)
VALUES
  ('list_calendar_events', 'List calendar events', 1, false, 45),
  ('create_calendar_event', 'Add a calendar event', 2, true, 160)
ON CONFLICT (tool) DO UPDATE SET
  label = excluded.label,
  cost = excluded.cost,
  is_write = excluded.is_write,
  sort = excluded.sort;

-- 2. Hardened additive-only RPC: public.mcp_create_calendar_event
CREATE OR REPLACE FUNCTION public.mcp_create_calendar_event(
  p_call_id uuid,
  p_title text,
  p_day date,
  p_all_day boolean DEFAULT false,
  p_start_time text DEFAULT '09:00',
  p_end_time text DEFAULT '10:00',
  p_repeat text DEFAULT 'Never',
  p_custom_every integer DEFAULT NULL,
  p_custom_unit text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_tag text DEFAULT 'Work',
  p_color text DEFAULT '#2B6BFF',
  p_is_starred boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := public.mcp_claim_call(p_call_id, 'create_calendar_event');
  v_tz text := public.mcp_user_tz(v_user);
  v_today date := (now() AT TIME ZONE v_tz)::date;
  v_title text := btrim(coalesce(p_title, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_all_day boolean := coalesce(p_all_day, false);
  v_start_time text;
  v_end_time text;
  v_repeat text := coalesce(nullif(btrim(p_repeat), ''), 'Never');
  v_custom_every integer := NULL;
  v_custom_unit text := NULL;
  v_tag text := coalesce(nullif(btrim(p_tag), ''), 'Work');
  v_color text := coalesce(nullif(btrim(p_color), ''), '#2B6BFF');
  v_is_starred boolean := coalesce(p_is_starred, false);
  v_row public.reminders;
BEGIN
  IF v_title = '' OR char_length(v_title) > 200 THEN
    RAISE EXCEPTION 'mcp: title must be between 1 and 200 characters' USING ERRCODE = '22023';
  END IF;

  IF p_day IS NULL THEN
    RAISE EXCEPTION 'mcp: a valid date is required' USING ERRCODE = '22023';
  END IF;

  IF p_day < (v_today - 365) OR p_day > (v_today + 3650) THEN
    RAISE EXCEPTION 'mcp: date must be within 1 year in the past to 10 years ahead' USING ERRCODE = '22023';
  END IF;

  IF v_description IS NOT NULL AND char_length(v_description) > 2000 THEN
    RAISE EXCEPTION 'mcp: description is too long' USING ERRCODE = '22023';
  END IF;

  IF v_repeat NOT IN ('Never', 'Daily', 'Weekly', 'Every 2 Weeks', 'Monthly', 'Yearly', 'Custom') THEN
    RAISE EXCEPTION 'mcp: invalid repeat value' USING ERRCODE = '22023';
  END IF;

  IF v_repeat = 'Custom' THEN
    IF p_custom_every IS NULL OR p_custom_every < 1 OR p_custom_every > 365 THEN
      RAISE EXCEPTION 'mcp: custom_every must be between 1 and 365' USING ERRCODE = '22023';
    END IF;
    IF p_custom_unit IS NULL OR p_custom_unit NOT IN ('Daily', 'Weekly', 'Monthly', 'Yearly') THEN
      RAISE EXCEPTION 'mcp: custom_unit must be Daily, Weekly, Monthly, or Yearly' USING ERRCODE = '22023';
    END IF;
    v_custom_every := p_custom_every;
    v_custom_unit := p_custom_unit;
  END IF;

  IF v_tag NOT IN ('Work', 'Health', 'Urgent', 'Study', 'Personal') THEN
    RAISE EXCEPTION 'mcp: invalid tag value' USING ERRCODE = '22023';
  END IF;

  IF v_color !~ '^#[0-9A-Fa-f]{6}$' THEN
    RAISE EXCEPTION 'mcp: invalid color value' USING ERRCODE = '22023';
  END IF;

  IF v_all_day THEN
    v_start_time := '09:00';
    v_end_time := '10:00';
  ELSE
    v_start_time := coalesce(nullif(btrim(p_start_time), ''), '09:00');
    v_end_time := coalesce(nullif(btrim(p_end_time), ''), '10:00');
    IF v_start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR v_end_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      RAISE EXCEPTION 'mcp: start_time and end_time must use 24-hour HH:MM format' USING ERRCODE = '22023';
    END IF;
    IF v_end_time <= v_start_time THEN
      RAISE EXCEPTION 'mcp: end_time must be after start_time' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.reminders (
    user_id,
    title,
    description,
    day,
    reminder_date,
    all_day,
    start_time,
    end_time,
    repeat,
    repeat_mode,
    custom_frequency,
    custom_every,
    custom_unit,
    timezone,
    is_active,
    updated_at,
    color,
    tag,
    is_starred,
    is_completed
  ) VALUES (
    v_user,
    v_title,
    v_description,
    to_char(p_day, 'YYYY-MM-DD'),
    p_day,
    v_all_day,
    v_start_time,
    v_end_time,
    v_repeat,
    v_repeat,
    v_custom_unit,
    v_custom_every,
    v_custom_unit,
    v_tz,
    true,
    now(),
    v_color,
    v_tag,
    v_is_starred,
    false
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'title', v_row.title,
    'date', v_row.day,
    'all_day', v_row.all_day,
    'start_time', CASE WHEN v_row.all_day THEN NULL ELSE v_row.start_time END,
    'end_time', CASE WHEN v_row.all_day THEN NULL ELSE v_row.end_time END,
    'repeat', v_row.repeat,
    'custom_every', v_row.custom_every,
    'custom_unit', v_row.custom_unit,
    'description', v_row.description,
    'tag', v_row.tag,
    'color', v_row.color,
    'is_starred', v_row.is_starred
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mcp_create_calendar_event(
  uuid, text, date, boolean, text, text, text, integer, text, text, text, text, boolean
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.mcp_create_calendar_event(
  uuid, text, date, boolean, text, text, text, integer, text, text, text, text, boolean
) TO authenticated;

COMMIT;
