-- What an offer is, read once for everyone (not once per person): the job really done, its level, the
-- years and the must-haves it asks, its sector. The sort of each person is then a set of rules on these
-- facts. Shared like the offers themselves; written by the scheduled job only.
create table if not exists public.offer_facts (
  offer_id uuid primary key references public.offers (id) on delete cascade,
  job text,
  family text,
  level text check (level in ('junior', 'confirme', 'senior')),
  years int,
  beginners boolean not null default false,
  musts jsonb not null default '[]'::jsonb,
  sector text,
  model text,
  read_at timestamptz not null default now()
);
alter table public.offer_facts enable row level security;
create policy "facts readable" on public.offer_facts for select to authenticated using (true);
