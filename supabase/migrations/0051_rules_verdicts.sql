-- The sort is now rules on facts read once per offer: its verdicts are marked 'rules'.
alter table public.offer_scores drop constraint if exists offer_scores_scored_by_check;
alter table public.offer_scores add constraint offer_scores_scored_by_check check (scored_by in ('prefilter', 'llm', 'rules', 'mock'));

-- Admin figures count the verdicts of the sort itself, by the model then by rules.
create or replace function public.admin_ai_levels()
returns table (level text, n bigint) language sql stable as $$
  select s.level, count(*)
  from public.offer_scores s
  join public.profiles p on p.id = s.user_id and s.criteria_version = p.criteria_version
  where s.scored_by in ('llm', 'rules') and not p.is_demo
  group by 1 order by 2 desc;
$$;
revoke execute on function public.admin_ai_levels() from public, anon, authenticated;
grant execute on function public.admin_ai_levels() to service_role;
