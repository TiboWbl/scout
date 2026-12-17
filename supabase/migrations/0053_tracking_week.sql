-- Suivi, refait le 17 décembre 2026 : ce qu'il faut pour dire où en est la semaine et ce qui a coincé.

-- When an application last changed stage (a reply: an interview, an offer, a refusal), kept by the
-- database itself so no screen can forget it.
alter table public.applications add column if not exists stage_changed_at timestamptz not null default now();
update public.applications
  set stage_changed_at = case when stage = 'postule' then coalesce(applied_at, updated_at) when stage = 'a_postuler' then created_at else updated_at end;

create or replace function public.applications_stage_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists applications_stage_changed on public.applications;
create trigger applications_stage_changed before update on public.applications
  for each row execute function public.applications_stage_changed();

-- What got in the way, said by the person after a refusal (optional).
alter table public.applications add column if not exists refusal_reason text
  check (refusal_reason in ('experience', 'profil', 'pourvu', 'sans_explication'));

-- Applications the person aims to send each week (optional, chosen in Suivi).
alter table public.profiles add column if not exists weekly_goal smallint check (weekly_goal between 1 and 30);
