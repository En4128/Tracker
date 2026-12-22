-- =============================================================================
-- Office Work Tracker — Supabase Postgres Schema & Row Level Security
-- Run this entire script in the Supabase SQL Editor (Dashboard -> SQL Editor).
-- =============================================================================

-- Enable pgcrypto if not already enabled (for gen_random_uuid)
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. MEETINGS TABLE
-- -----------------------------------------------------------------------------
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  activity_type text not null,
  description text not null default '',
  start_time time not null,
  end_time time not null,
  duration integer not null check (duration > 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_meetings_user_date
  on public.meetings (user_id, date desc, start_time desc);

alter table public.meetings enable row level security;

drop policy if exists "meetings_select_own" on public.meetings;
create policy "meetings_select_own"
  on public.meetings for select
  using (auth.uid() = user_id);

drop policy if exists "meetings_insert_own" on public.meetings;
create policy "meetings_insert_own"
  on public.meetings for insert
  with check (auth.uid() = user_id);

drop policy if exists "meetings_update_own" on public.meetings;
create policy "meetings_update_own"
  on public.meetings for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "meetings_delete_own" on public.meetings;
create policy "meetings_delete_own"
  on public.meetings for delete
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 2. WORK LOG TABLE
-- -----------------------------------------------------------------------------
create table if not exists public.work_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  day text not null,
  location text not null check (location in ('Office', 'WFH')),
  check_in time not null,
  check_out time not null,
  break_minutes integer not null default 0 check (break_minutes >= 0),
  total_hrs numeric(6, 2) not null check (total_hrs > 0),
  net_hrs numeric(6, 2) not null check (net_hrs >= 0),
  task_title text not null,
  description text not null default '',
  status text not null check (status in ('Completed', 'In Progress', 'Pending', 'Cancelled', 'Deferred')),
  remarks text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_work_log_user_date
  on public.work_log (user_id, date desc, check_in desc);

alter table public.work_log enable row level security;

drop policy if exists "work_log_select_own" on public.work_log;
create policy "work_log_select_own"
  on public.work_log for select
  using (auth.uid() = user_id);

drop policy if exists "work_log_insert_own" on public.work_log;
create policy "work_log_insert_own"
  on public.work_log for insert
  with check (auth.uid() = user_id);

drop policy if exists "work_log_update_own" on public.work_log;
create policy "work_log_update_own"
  on public.work_log for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "work_log_delete_own" on public.work_log;
create policy "work_log_delete_own"
  on public.work_log for delete
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 3. REMINDERS TABLE
-- -----------------------------------------------------------------------------
create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null,
  tracker_type text not null check (tracker_type in ('Meetings', 'Work Log', 'Both')),
  title text not null,
  notes text not null default '',
  reminder_date date not null,
  reminder_time time not null,
  lead_minutes integer not null default 0 check (lead_minutes >= 0 and lead_minutes <= 1440),
  remind_at timestamptz not null,
  repeat_rule text not null default 'once' check (repeat_rule in ('once', 'daily', 'weekdays', 'weekly')),
  status text not null default 'Scheduled' check (status in ('Scheduled', 'Sent', 'Paused', 'Failed')),
  last_sent_at timestamptz,
  last_error text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_reminders_user_remind_at
  on public.reminders (user_id, remind_at asc);

create index if not exists idx_reminders_due_dispatch
  on public.reminders (status, remind_at asc)
  where status = 'Scheduled';

alter table public.reminders enable row level security;

drop policy if exists "reminders_select_own" on public.reminders;
create policy "reminders_select_own"
  on public.reminders for select
  using (auth.uid() = user_id);

drop policy if exists "reminders_insert_own" on public.reminders;
create policy "reminders_insert_own"
  on public.reminders for insert
  with check (auth.uid() = user_id);

drop policy if exists "reminders_update_own" on public.reminders;
create policy "reminders_update_own"
  on public.reminders for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "reminders_delete_own" on public.reminders;
create policy "reminders_delete_own"
  on public.reminders for delete
  using (auth.uid() = user_id);
