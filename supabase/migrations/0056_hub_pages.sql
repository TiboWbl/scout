-- Pages of hub sites already read (Taleez), so that none is opened twice: the site limits the pace.
create table if not exists hub_pages (
  url text primary key,
  hub text not null,
  read_at timestamptz not null default now()
);
alter table hub_pages enable row level security;
