-- RNA/HHA registration fee by card through strmera (rna-pay function: pay / paid / sync).
-- Every 30 minutes the rna-pay function records paid Stripe checkouts whose student closed the tab before returning.
insert into private.job_tokens (name, token)
select 'rna_payments', encode(extensions.gen_random_bytes(24), 'hex')
where not exists (select 1 from private.job_tokens where name = 'rna_payments');

create or replace function public.rna_job_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.job_tokens where name = 'rna_payments' and token = p_token)
$$;
revoke all on function public.rna_job_ok(text) from public, anon, authenticated;

select cron.schedule('rna-card-payments', '*/30 * * * *', $job$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/rna-pay/sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'rna_payments')),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
$job$);
