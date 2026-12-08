-- Keep member report history private while granting the verified Guftin Official owner
-- access to a dedicated moderation inbox. Report evidence is supplied by the reporter.
alter table public.kc_spam_reports
  add column if not exists evidence_snapshot jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'kc_spam_reports_evidence_snapshot_array_check'
      and conrelid = 'public.kc_spam_reports'::regclass
  ) then
    alter table public.kc_spam_reports
      add constraint kc_spam_reports_evidence_snapshot_array_check
      check (jsonb_typeof(evidence_snapshot) = 'array') not valid;
  end if;
end;
$$;

alter table public.kc_spam_reports
  validate constraint kc_spam_reports_evidence_snapshot_array_check;

create index if not exists kc_spam_reports_pending_created_idx
  on public.kc_spam_reports(status, created_at desc);

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.kc_is_guftin_official_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.kc_channels c
    join auth.users u on u.id = c.owner_id
    where c.handle = 'guftin-official'
      and c.is_official = true
      and c.owner_id = (select auth.uid())
      and lower(u.email) = 'guftinofficle@gmail.com'
  );
$function$;

revoke all on function private.kc_is_guftin_official_owner() from public, anon, authenticated;
grant execute on function private.kc_is_guftin_official_owner() to authenticated;

drop policy if exists kc_spam_reports_reporter_read on public.kc_spam_reports;
create policy kc_spam_reports_reporter_read
  on public.kc_spam_reports
  for select
  to authenticated
  using (
    reporter_id = (select auth.uid())
    or target_user_id = (select auth.uid())
    or private.kc_is_guftin_official_owner()
  );

drop policy if exists kc_spam_reports_official_update on public.kc_spam_reports;
create policy kc_spam_reports_official_update
  on public.kc_spam_reports
  for update
  to authenticated
  using (private.kc_is_guftin_official_owner())
  with check (private.kc_is_guftin_official_owner());
