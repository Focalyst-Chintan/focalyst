-- ============================================================================
-- Backfill Pre-Dec 14 (Nov 21 - Dec 17) Supabase -> Azure PostgreSQL Parity
-- Safe & idempotent: uses ON CONFLICT DO NOTHING and verifies user_id exists
-- in public.users before inserting. DO NOT run automatically without review.
-- ============================================================================

BEGIN;

-- 1. Backfill missing daily_focus_activity rows (15 rows across valid Azure users,
-- including Dec 4 = 5m, Dec 5 = 45m, Dec 11 = 2m, Dec 13 = 11m for 1a129e58-...)
INSERT INTO public.daily_focus_activity (
  id, user_id, date, focus_time_minutes, break_time_minutes, created_at, updated_at
)
SELECT
  v.id::uuid,
  v.user_id::uuid,
  v.date::date,
  v.focus_time_minutes,
  v.break_time_minutes,
  v.created_at::timestamptz,
  v.updated_at::timestamptz
FROM (
  VALUES
    ('19d778c4-4a07-4961-a37f-312d167b8da7', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-11-23', 116::double precision, 5::double precision, '2026-11-22T19:34:55.420186+00:00', '2026-11-22T19:34:55.420186+00:00'),
    ('df54c3f1-ed79-4550-9744-d0b05bef3a71', 'f190e509-8edd-4944-82ac-b9c0e55e2933', '2026-11-24', 25::double precision, 5::double precision, '2026-11-25T00:43:00.926271+00:00', '2026-11-25T00:43:00.926271+00:00'),
    ('49780441-fffe-4d25-b56a-01dd367acf78', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-12-04', 5::double precision, 0::double precision, '2026-12-04T16:43:26.976906+00:00', '2026-12-04T16:43:26.976906+00:00'),
    ('f953a8cc-b4da-4da2-9668-e3f54353ea8e', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-12-05', 45::double precision, 20::double precision, '2026-12-05T05:45:51.900352+00:00', '2026-12-05T05:45:51.900352+00:00'),
    ('42b25fd4-b4ae-4ae8-bd20-cefddc712436', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-12-11', 2::double precision, 2::double precision, '2026-12-11T15:20:04.921576+00:00', '2026-12-11T15:20:04.921576+00:00'),
    ('a1b8f9a3-afcb-4fa9-97e4-a76bb01534c0', 'b942f797-c1ab-43e5-8c84-ae9bbc817dae', '2026-12-17', 25::double precision, 2::double precision, '2026-12-17T13:02:51.649451+00:00', '2026-12-17T13:02:51.649451+00:00'),
    ('fe31875a-7931-4ede-8512-c06168a22da9', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-11-21', 50::double precision, 0::double precision, '2026-11-21T15:09:56.504332+00:00', '2026-11-21T15:09:56.504332+00:00'),
    ('5fdc9a45-47c8-46aa-94fa-794730e58983', 'cbbd3a51-f1f3-452b-8383-90b2a8b0b0a2', '2026-12-04', 25::double precision, 5::double precision, '2026-12-04T18:14:18.344298+00:00', '2026-12-04T18:14:18.344298+00:00'),
    ('930b71c7-a4fe-4c76-b994-94e60f18da80', 'cbbd3a51-f1f3-452b-8383-90b2a8b0b0a2', '2026-12-07', 50::double precision, 5::double precision, '2026-12-07T17:48:52.500261+00:00', '2026-12-07T17:48:52.500261+00:00'),
    ('13691fb2-0b12-4c61-9d71-0c695797f12e', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-11-29', 75::double precision, 15::double precision, '2026-11-29T06:17:43.465114+00:00', '2026-11-29T06:17:43.465114+00:00'),
    ('29f5370d-f3d5-4246-a45d-25099c32987e', 'cbbd3a51-f1f3-452b-8383-90b2a8b0b0a2', '2026-12-05', 25::double precision, 5::double precision, '2026-12-04T18:43:06.126649+00:00', '2026-12-04T18:43:06.126649+00:00'),
    ('aab94527-b38a-435c-8a04-5e26bf1334b2', 'cbbd3a51-f1f3-452b-8383-90b2a8b0b0a2', '2026-12-08', 0::double precision, 5::double precision, '2026-12-07T18:41:23.24295+00:00', '2026-12-07T18:41:23.24295+00:00'),
    ('5f78792e-6921-4c89-a2a2-9b1a1853d641', '017317d0-ef1a-4866-a248-edfbe882cbb2', '2026-11-21', 1::double precision, 0::double precision, '2026-11-20T19:38:53.190891+00:00', '2026-11-20T19:38:53.190891+00:00'),
    ('fe8665f3-a8a3-48f3-9c3e-e85b66dbb2ea', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-12-13', 11::double precision, 0::double precision, '2026-12-13T04:27:21.552992+00:00', '2026-12-13T04:27:21.552992+00:00'),
    ('34c0fd0f-f0d7-40eb-ac62-611c141cc262', '1a129e58-17e2-4693-ae0b-ab99067060ff', '2026-11-22', 25::double precision, 5::double precision, '2026-11-22T06:13:02.409657+00:00', '2026-11-22T06:13:02.409657+00:00')
) AS v(id, user_id, date, focus_time_minutes, break_time_minutes, created_at, updated_at)
WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = v.user_id::uuid)
ON CONFLICT DO NOTHING;

-- 2. Backfill missing pomodoro_sessions rows (2 rows)
INSERT INTO public.pomodoro_sessions (
  id, user_id, task_id, focus_minutes, break_minutes,
  sets_planned, sets_completed, was_completed, started_at, completed_at, created_at
)
SELECT
  v.id::uuid,
  v.user_id::uuid,
  NULL::uuid,
  v.focus_minutes,
  v.break_minutes,
  v.sets_planned,
  v.sets_completed,
  v.was_completed,
  v.started_at::timestamptz,
  v.completed_at::timestamptz,
  v.created_at::timestamptz
FROM (
  VALUES
    ('b54a3cbe-1948-43ed-a603-a191aa2b0427', 'b942f797-c1ab-43e5-8c84-ae9bbc817dae', 25, 0, 4, 1, false, '2026-12-17T12:37:48.204+00:00', '2026-12-17T13:02:48.586+00:00', '2026-12-17T13:02:49.597333+00:00'),
    ('0041b1a4-dd72-473d-a12e-bed41a32b3d3', 'b942f797-c1ab-43e5-8c84-ae9bbc817dae', 0, 2, 4, 0, false, '2026-12-17T12:37:48.204+00:00', '2026-12-17T13:04:50.794+00:00', '2026-12-17T13:04:52.406284+00:00')
) AS v(id, user_id, focus_minutes, break_minutes, sets_planned, sets_completed, was_completed, started_at, completed_at, created_at)
WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = v.user_id::uuid)
ON CONFLICT DO NOTHING;

-- 3. Backfill missing tasks rows (4 rows)
INSERT INTO public.tasks (
  id, user_id, title, description, due_date, due_time, priority,
  is_flagged, is_completed, completed_at, reminder_time, tags,
  created_at, updated_at, position, start_time, end_time
)
SELECT
  v.id::uuid,
  v.user_id::uuid,
  v.title,
  NULL::text,
  v.due_date::date,
  v.due_time::time,
  v.priority,
  false,
  false,
  NULL::timestamptz,
  NULL::timestamptz,
  ARRAY[]::text[],
  v.created_at::timestamptz,
  v.updated_at::timestamptz,
  v.position,
  v.start_time::time,
  v.end_time::time
FROM (
  VALUES
    ('1ef24841-5bfe-40d9-806b-8cdfb5f75052', '017317d0-ef1a-4866-a248-edfbe882cbb2', 'Review Notes', '2026-12-12', '20:00:00', 'medium', '2026-12-11T17:52:18.025188+00:00', '2026-12-11T17:52:18.025188+00:00', 0, NULL, NULL),
    ('e3d4516d-b4e5-4c5f-a780-7fc4f0ec22ae', '1a129e58-17e2-4693-ae0b-ab99067060ff', 'App Store submission', '2026-12-13', NULL, 'high', '2026-12-13T09:07:34.241516+00:00', '2026-12-13T09:07:34.241516+00:00', 0, '09:00:00', '10:00:00'),
    ('6f46d0a4-f2e5-4b02-9d64-5a62d6f57ede', 'cbbd3a51-f1f3-452b-8383-90b2a8b0b0a2', 'Walk', '2026-12-01', NULL, 'high', '2026-12-01T15:25:58.729459+00:00', '2026-12-02T12:40:13.437425+00:00', 1, '09:00:00', '10:00:00'),
    ('08fe0b1d-1399-4091-ba53-ee5befd79322', 'cbbd3a51-f1f3-452b-8383-90b2a8b0b0a2', 'Dance', '2026-12-01', NULL, 'low', '2026-12-01T15:26:10.982762+00:00', '2026-12-02T12:40:13.437425+00:00', 2, '09:00:00', '10:00:00')
) AS v(id, user_id, title, due_date, due_time, priority, created_at, updated_at, position, start_time, end_time)
WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = v.user_id::uuid)
ON CONFLICT DO NOTHING;

COMMIT;
