-- When a company's own site was last searched for its career page (the weekly discovery).
alter table companies add column if not exists site_checked_at timestamptz;
