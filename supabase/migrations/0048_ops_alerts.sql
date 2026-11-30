-- One email per outage: an alert is open from its first email until a pass runs clean again. Read and
-- written by the scheduled job only (service role); no user can see it.
create table if not exists public.ops_alerts (
  kind text primary key,
  opened_at timestamptz not null default now(),
  last_run text
);
alter table public.ops_alerts enable row level security;
