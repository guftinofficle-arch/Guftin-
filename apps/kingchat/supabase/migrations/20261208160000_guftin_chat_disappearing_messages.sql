-- Conversation-wide disappearing messages with server-enforced expiry.
alter table public.kc_messages
  add column if not exists expires_at timestamptz;

create index if not exists kc_messages_expiring_conversation_idx
  on public.kc_messages(conversation_id, expires_at)
  where expires_at is not null;

create table if not exists public.kc_conversation_settings (
  conversation_id uuid primary key references public.kc_conversations(id) on delete cascade,
  disappearing_seconds integer not null default 0
    check (disappearing_seconds in (0, 86400, 604800, 7776000)),
  updated_by uuid not null references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now(),
  check (public.kc_is_conversation_member(conversation_id))
);

create index if not exists kc_conversation_settings_updated_idx
  on public.kc_conversation_settings(updated_at desc);

alter table public.kc_conversation_settings enable row level security;

drop policy if exists kc_conversation_settings_member_read on public.kc_conversation_settings;
create policy kc_conversation_settings_member_read
  on public.kc_conversation_settings
  for select to authenticated
  using (public.kc_is_conversation_member(conversation_id));

drop policy if exists kc_conversation_settings_member_insert on public.kc_conversation_settings;
create policy kc_conversation_settings_member_insert
  on public.kc_conversation_settings
  for insert to authenticated
  with check (
    updated_by = (select auth.uid())
    and public.kc_is_conversation_member(conversation_id)
  );

drop policy if exists kc_conversation_settings_member_update on public.kc_conversation_settings;
create policy kc_conversation_settings_member_update
  on public.kc_conversation_settings
  for update to authenticated
  using (public.kc_is_conversation_member(conversation_id))
  with check (
    updated_by = (select auth.uid())
    and public.kc_is_conversation_member(conversation_id)
  );

grant select, insert, update on public.kc_conversation_settings to authenticated;
revoke all on public.kc_conversation_settings from anon;

create or replace function public.kc_apply_disappearing_message_expiry()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_seconds integer;
begin
  if new.expires_at is not null then
    return new;
  end if;

  select s.disappearing_seconds
    into v_seconds
  from public.kc_conversation_settings s
  where s.conversation_id = new.conversation_id;

  if coalesce(v_seconds, 0) > 0 then
    new.expires_at := pg_catalog.now() + pg_catalog.make_interval(secs => v_seconds);
  end if;

  return new;
end;
$$;

drop trigger if exists kc_messages_apply_disappearing_expiry on public.kc_messages;
create trigger kc_messages_apply_disappearing_expiry
  before insert on public.kc_messages
  for each row
  execute function public.kc_apply_disappearing_message_expiry();

-- Runs only from pg_cron as the database owner. The function is not exposed to clients.
create or replace function public.kc_purge_expired_messages()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.kc_messages
  where expires_at is not null
    and expires_at <= pg_catalog.now();

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.kc_purge_expired_messages() from public, anon, authenticated;

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job
    where jobname = 'guftin-purge-expired-chat-messages'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'guftin-purge-expired-chat-messages',
    '* * * * *',
    'select public.kc_purge_expired_messages();'
  );
end;
$$;
