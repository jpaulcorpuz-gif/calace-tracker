-- Covid vaccination: a requirement for students at Sacramento clinical sites only (strmera shows it only for them).
alter table public.students add column if not exists covid_vaccine boolean not null default false;
