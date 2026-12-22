-- La phrase de l'annonce qui dit l'expérience demandée, mot pour mot : la preuve montrée à l'écran.
alter table public.offers add column if not exists experience_quote text;
-- Quand la page d'une offre de moteur a été vue en ligne pour la dernière fois (une offre de page
-- carrière est vérifiée à chaque lecture : last_seen_at).
alter table public.offers add column if not exists open_checked_at timestamptz;
