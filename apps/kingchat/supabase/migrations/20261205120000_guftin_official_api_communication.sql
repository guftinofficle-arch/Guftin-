-- Seed a one-way Guftin Official inbox for each account and gate outgoing
-- Official messages with an owner-controlled per-user API Communication switch.
alter table public.kc_conversation_members
  add column if not exists official_api_enabled boolean not null default false;

create index if not exists kc_official_api_enabled_conversation_idx
  on public.kc_conversation_members(conversation_id, user_id)
  where official_api_enabled = true;

create or replace function private.kc_ensure_official_direct_chat(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_official_owner uuid;
  v_conversation uuid;
begin
  select ch.owner_id into v_official_owner
  from public.kc_channels ch
  join auth.users owner_user on owner_user.id = ch.owner_id
  where ch.handle = 'guftin-official'
    and ch.is_official = true
    and lower(owner_user.email) = 'guftinofficle@gmail.com'
  order by ch.created_at desc
  limit 1;

  if v_official_owner is null or p_user_id is null or p_user_id = v_official_owner then
    return null;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      'guftin-official-direct:' || least(v_official_owner::text, p_user_id::text)
        || ':' || greatest(v_official_owner::text, p_user_id::text),
      0
    )
  );

  select c.id into v_conversation
  from public.kc_conversations c
  where c.kind = 'direct'
    and c.is_self = false
    and exists (
      select 1 from public.kc_conversation_members owner_member
      where owner_member.conversation_id = c.id
        and owner_member.user_id = v_official_owner
    )
    and exists (
      select 1 from public.kc_conversation_members recipient_member
      where recipient_member.conversation_id = c.id
        and recipient_member.user_id = p_user_id
    )
    and (
      select count(*) from public.kc_conversation_members all_members
      where all_members.conversation_id = c.id
    ) = 2
  order by c.created_at
  limit 1;

  if v_conversation is null then
    insert into public.kc_conversations(kind, created_by, is_self)
    values ('direct', v_official_owner, false)
    returning id into v_conversation;
  end if;

  insert into public.kc_conversation_members(conversation_id, user_id, role, hidden_at)
  values
    (v_conversation, v_official_owner, 'member', null),
    (v_conversation, p_user_id, 'member', null)
  on conflict (conversation_id, user_id)
  do update set hidden_at = null;

  return v_conversation;
end;
$function$;

revoke all on function private.kc_ensure_official_direct_chat(uuid)
  from public, anon, authenticated;

create or replace function private.kc_seed_official_direct_chat_after_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.kc_ensure_official_direct_chat(new.id);
  return new;
end;
$function$;

revoke all on function private.kc_seed_official_direct_chat_after_signup()
  from public, anon, authenticated;

drop trigger if exists kc_seed_official_direct_chat_after_signup on auth.users;
create trigger kc_seed_official_direct_chat_after_signup
after insert on auth.users
for each row execute function private.kc_seed_official_direct_chat_after_signup();

-- Backfill all existing active accounts, including accounts with no prior chat.
do $seed$
declare
  account_row record;
begin
  for account_row in
    select u.id
    from auth.users u
    where u.deleted_at is null
      and lower(coalesce(u.email, '')) <> 'guftinofficle@gmail.com'
  loop
    perform private.kc_ensure_official_direct_chat(account_row.id);
  end loop;
end;
$seed$;

create or replace function public.kc_set_official_api_communication(
  p_conversation_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_official_owner uuid;
  v_recipient uuid;
  v_channel_conversation uuid;
begin
  if v_actor is null then
    raise exception 'Sign in required.' using errcode = '28000';
  end if;

  select u.id into v_official_owner
  from auth.users u
  where lower(u.email) = 'guftinofficle@gmail.com'
  limit 1;

  if v_official_owner is null or v_actor <> v_official_owner then
    raise exception 'Only the verified Guftin Official account can change API Communication.'
      using errcode = '42501';
  end if;

  select recipient_member.user_id into v_recipient
  from public.kc_conversations c
  join public.kc_conversation_members owner_member
    on owner_member.conversation_id = c.id
   and owner_member.user_id = v_official_owner
  join public.kc_conversation_members recipient_member
    on recipient_member.conversation_id = c.id
   and recipient_member.user_id <> v_official_owner
  where c.id = p_conversation_id
    and c.kind = 'direct'
    and c.is_self = false
    and (
      select count(*) from public.kc_conversation_members all_members
      where all_members.conversation_id = c.id
    ) = 2
  limit 1
  for update of recipient_member;

  if v_recipient is null then
    raise exception 'This is not a valid Guftin Official member chat.'
      using errcode = '22023';
  end if;

  if coalesce(p_enabled, false) then
    select ch.conversation_id into v_channel_conversation
    from public.kc_channels ch
    where ch.owner_id = v_official_owner
      and ch.handle = 'guftin-official'
      and ch.is_official = true
    order by ch.created_at desc
    limit 1;

    if v_channel_conversation is null or not exists (
      select 1
      from public.kc_conversation_members follower
      where follower.conversation_id = v_channel_conversation
        and follower.user_id = v_recipient
    ) then
      raise exception 'This member must follow Guftin Official before API Communication can be enabled.'
        using errcode = '42501';
    end if;
  end if;

  update public.kc_conversation_members
  set official_api_enabled = coalesce(p_enabled, false)
  where conversation_id = p_conversation_id
    and user_id = v_recipient;

  return coalesce(p_enabled, false);
end;
$function$;

revoke all on function public.kc_set_official_api_communication(uuid, boolean)
  from public, anon;
grant execute on function public.kc_set_official_api_communication(uuid, boolean)
  to authenticated;

-- Keep auth.users lookups inside a tightly scoped SECURITY DEFINER helper.
-- RLS policy expressions run with the caller's privileges, so they should not
-- query the private Auth schema directly.
create or replace function public.kc_official_api_can_send(
  p_conversation_id uuid,
  p_sender_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_official_owner uuid;
  v_recipient uuid;
  v_is_official_direct boolean;
begin
  select u.id into v_official_owner
  from auth.users u
  where lower(u.email) = 'guftinofficle@gmail.com'
  limit 1;

  if v_official_owner is null then
    return true;
  end if;

  select exists (
    select 1
    from public.kc_conversations c
    join public.kc_conversation_members owner_member
      on owner_member.conversation_id = c.id
     and owner_member.user_id = v_official_owner
    where c.id = p_conversation_id
      and c.kind = 'direct'
      and c.is_self = false
  ) into v_is_official_direct;

  if not v_is_official_direct then
    return true;
  end if;

  if p_sender_id is distinct from v_official_owner then
    return false;
  end if;

  select recipient_member.user_id into v_recipient
  from public.kc_conversation_members recipient_member
  where recipient_member.conversation_id = p_conversation_id
    and recipient_member.user_id <> v_official_owner
  order by recipient_member.joined_at
  limit 1;

  if v_recipient is null then
    return false;
  end if;

  return exists (
    select 1
    from public.kc_conversation_members recipient_member
    join public.kc_channels official_channel
      on official_channel.owner_id = v_official_owner
     and official_channel.handle = 'guftin-official'
     and official_channel.is_official = true
    join public.kc_conversation_members follower
      on follower.conversation_id = official_channel.conversation_id
     and follower.user_id = v_recipient
    where recipient_member.conversation_id = p_conversation_id
      and recipient_member.user_id = v_recipient
      and recipient_member.official_api_enabled = true
  );
end;
$function$;

revoke all on function public.kc_official_api_can_send(uuid, uuid)
  from public, anon;
grant execute on function public.kc_official_api_can_send(uuid, uuid)
  to authenticated;

-- Rebuild the insert policy with the one-way Official rule while preserving
-- ordinary direct/group messaging and channel-owner publishing permissions.
drop policy if exists "members send messages and channel owners publish"
  on public.kc_messages;

create policy "members send messages and channel owners publish"
on public.kc_messages
for insert
to authenticated
with check (
  sender_id = (select auth.uid())
  and public.kc_is_conversation_member(conversation_id)
  and public.kc_official_api_can_send(conversation_id, sender_id)
  and (
    not exists (
      select 1
      from public.kc_conversations channel_chat
      where channel_chat.id = kc_messages.conversation_id
        and channel_chat.kind = 'channel'
    )
    or public.kc_can_publish_channel(conversation_id)
  )
);

-- A trigger is the second authorization layer, including for server-side jobs
-- that may bypass RLS. Recipients and the owner cannot use alternate insert paths.
create or replace function private.kc_guard_official_api_message_sender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_official_owner uuid;
  v_recipient uuid;
  v_is_official_chat boolean;
begin
  select u.id into v_official_owner
  from auth.users u
  where lower(u.email) = 'guftinofficle@gmail.com'
  limit 1;

  if v_official_owner is null then
    return new;
  end if;

  select exists (
    select 1
    from public.kc_conversations c
    join public.kc_conversation_members official_member
      on official_member.conversation_id = c.id
     and official_member.user_id = v_official_owner
    where c.id = new.conversation_id
      and c.kind = 'direct'
      and c.is_self = false
  ) into v_is_official_chat;

  if not v_is_official_chat then
    return new;
  end if;

  if new.sender_id is distinct from v_official_owner then
    raise exception 'Message sending is only available from Guftin Official.'
      using errcode = '42501';
  end if;

  select recipient_member.user_id into v_recipient
  from public.kc_conversation_members recipient_member
  where recipient_member.conversation_id = new.conversation_id
    and recipient_member.user_id <> v_official_owner
  order by recipient_member.joined_at
  limit 1;

  if v_recipient is null or not exists (
    select 1
    from public.kc_conversation_members recipient_member
    where recipient_member.conversation_id = new.conversation_id
      and recipient_member.user_id = v_recipient
      and recipient_member.official_api_enabled = true
  ) then
    raise exception 'Turn on API Communication for this member before sending.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.kc_channels official_channel
    join public.kc_conversation_members follower
      on follower.conversation_id = official_channel.conversation_id
     and follower.user_id = v_recipient
    where official_channel.owner_id = v_official_owner
      and official_channel.handle = 'guftin-official'
      and official_channel.is_official = true
  ) then
    raise exception 'This member must follow Guftin Official before receiving messages.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

revoke all on function private.kc_guard_official_api_message_sender()
  from public, anon, authenticated;

drop trigger if exists kc_guard_official_api_message_sender
  on public.kc_messages;
create trigger kc_guard_official_api_message_sender
before insert on public.kc_messages
for each row execute function private.kc_guard_official_api_message_sender();
