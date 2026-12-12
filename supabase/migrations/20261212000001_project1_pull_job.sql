-- Every-15-minutes copy of new BLS and RNA/HHA sign-ups from Project1 (function project1-pull).
insert into private.job_tokens (name, token)
values ('project1_pull', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (name) do nothing;

create or replace function public.project1_job_ok(p_token text)
returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from private.job_tokens where name = 'project1_pull' and token = p_token) $$;
revoke all on function public.project1_job_ok(text) from public, anon, authenticated;
grant execute on function public.project1_job_ok(text) to service_role;

-- The schedule (added 2026-12-12 after the function was deployed; cron job 10):
-- select cron.schedule('project1-pull', '*/15 * * * *', $c$
--   select net.http_post(
--     url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/project1-pull/run',
--     headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'project1_pull')),
--     body := '{}'::jsonb, timeout_milliseconds := 120000);
-- $c$);
