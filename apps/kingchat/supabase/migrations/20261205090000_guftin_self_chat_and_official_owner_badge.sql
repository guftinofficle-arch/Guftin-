-- Guftin self-chat and automatic Official owner badge.
-- A self-chat is a one-member encrypted direct conversation, not a direct
-- conversation with a fabricated second account.
alter table public.kc_conversations
  add column if not exists is_self boolean not null default false;

do $migration$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'kc_conversations_self_kind_check'
      and conrelid = 'public.kc_conversations'::regclass
  ) then
    alter table public.kc_conversations
      add constraint kc_conversations_self_kind_check
      check (not is_self or (kind = 'direct' and created_by is not null));
  end if;
end;
$migration$;

create unique index if not exists kc_one_self_conversation_per_owner
  on public.kc_conversations(created_by)
  where is_self = true;

create or replace function private.kc_guard_self_chat_membership()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_owner uuid;
begin
  select c.created_by into v_owner
  from public.kc_conversations c
  where c.id = new.conversation_id and c.is_self = true;
  if v_owner is not null and new.user_id <> v_owner then
    raise exception 'A personal You chat can only belong to its owner.'
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists kc_guard_self_chat_membership
  on public.kc_conversation_members;
create trigger kc_guard_self_chat_membership
before insert or update of conversation_id, user_id
on public.kc_conversation_members
for each row execute function private.kc_guard_self_chat_membership();
revoke all on function private.kc_guard_self_chat_membership()
  from public, anon, authenticated;

create or replace function public.kc_start_self_conversation()
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_conversation uuid;
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('guftin-self-chat:' || v_uid::text, 0)
  );
  select c.id into v_conversation
  from public.kc_conversations c
  where c.is_self = true and c.created_by = v_uid
  order by c.created_at limit 1;
  if v_conversation is null then
    insert into public.kc_conversations(kind, title, created_by, is_self)
    values ('direct', null, v_uid, true)
    returning id into v_conversation;
  end if;
  insert into public.kc_conversation_members(
    conversation_id, user_id, role, hidden_at
  )
  values (v_conversation, v_uid, 'member', null)
  on conflict (conversation_id, user_id)
  do update set hidden_at = null;
  return v_conversation;
end;
$function$;

revoke all on function public.kc_start_self_conversation() from public, anon;
grant execute on function public.kc_start_self_conversation() to authenticated;

-- Activate the badge only for the account that owns the verified official channel.
insert into public.kc_official_badges(user_id, granted_by, granted_at, revoked_at)
select c.owner_id, c.owner_id, now(), null
from public.kc_channels c
join auth.users u on u.id = c.owner_id
where c.handle = 'guftin-official'
  and c.is_official = true
  and lower(u.email) = 'guftinofficle@gmail.com'
on conflict (user_id) do update
set granted_by = excluded.granted_by,
    granted_at = case
      when public.kc_official_badges.revoked_at is not null then now()
      else public.kc_official_badges.granted_at
    end,
    revoked_at = null;
