-- CEU: while the old Apps Script form and check-in page are still in use, copy their new sign-ups and check-ins from
-- Project1 every 15 minutes (the same as the "Bring in old-form sign-ups" button). Remove the schedule once the old form is retired:
--   select cron.unschedule('ceu-pull-old');
insert into private.job_tokens (name, token)
select 'ceu_pull', encode(extensions.gen_random_bytes(24), 'hex')
where not exists (select 1 from private.job_tokens where name = 'ceu_pull');

create or replace function public.ceu_job_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.job_tokens where name = 'ceu_pull' and token = p_token)
$$;
revoke all on function public.ceu_job_ok(text) from public, anon, authenticated;

select cron.schedule('ceu-pull-old', '*/15 * * * *', $job$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/ceu/pull-old',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'ceu_pull')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$job$);
