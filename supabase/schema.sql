-- All team data lives in one row. Only the server function (service role) can read or write it.
create table if not exists public.app_state (
  id int primary key,
  data jsonb not null,
  version int not null default 0
);
alter table public.app_state enable row level security;
