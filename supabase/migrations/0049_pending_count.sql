-- How many online offers a person's search has not sorted yet, in one query (the layout of every page
-- asks it): two counts over every offer and every score were the slowest part of each page.
create or replace function public.pending_count(p_user uuid, p_version int)
returns int
language sql stable security invoker as $$
  select count(*)::int
  from public.offers o
  where o.archived_at is null
    and not exists (select 1 from public.offer_scores s where s.user_id = p_user and s.criteria_version = p_version and s.offer_id = o.id);
$$;
revoke execute on function public.pending_count(uuid, int) from public, anon;
grant execute on function public.pending_count(uuid, int) to authenticated, service_role;
