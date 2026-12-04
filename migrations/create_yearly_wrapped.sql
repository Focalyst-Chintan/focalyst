-- ============================================================================
-- Focalyst Yearly Wrapped · Azure PostgreSQL Migration
-- Safe to run more than once (idempotent).
-- ============================================================================

create table if not exists public.yearly_wrapped (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  year integer not null,
  timezone text not null default 'Asia/Kolkata',
  unlock_at timestamptz not null,
  expires_at timestamptz not null,
  archetype_key text not null,
  overall_percentile numeric(5,2) not null,
  percentile_label text not null,
  payload jsonb not null,
  ai_verdict text,
  ai_motto text,
  compiled_at timestamptz not null default now(),
  unique (user_id, year)
);

create index if not exists idx_yearly_wrapped_user_year
  on public.yearly_wrapped (user_id, year);
