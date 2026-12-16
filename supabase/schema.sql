-- All team data lives in one row. Only the server function (service role) can read or write it.
create table if not exists public.app_state (
  id int primary key,
  data jsonb not null,
  version int not null default 0
);
alter table public.app_state enable row level security;

-- Daily reminder to the owner at 10:00 Moscow (07:00 UTC) about payments due in 3 days.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('pay-reminders', '0 7 * * *', $$ select net.http_post(url := 'https://ssdqgwypdhzxacvfrlyj.supabase.co/functions/v1/api', body := '{"cron":true}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb) $$);
