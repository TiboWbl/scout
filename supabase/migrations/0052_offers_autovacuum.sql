-- Every collection rewrites last_seen_at on every offer still listed (14 000 rows, three times a day).
-- Until autovacuum passes, counting the offers online reads every row again: 10 s on 17 December 2026,
-- past the API's time limit. Vacuumed sooner and faster, the count stays an index read (0.1 s).
alter table public.offers set (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02, autovacuum_vacuum_cost_delay = 0);
