-- Harden Official direct chats against extra members and stale channel follows.
-- A direct Official conversation must have exactly one recipient plus the owner.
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
  v_member_count integer;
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

  select count(*) into v_member_count
  from public.kc_conversation_members member_row
  where member_row.conversation_id = p_conversation_id;

  if v_member_count <> 2 or p_sender_id is distinct from v_official_owner then
    return false;
  end if;

  select recipient_member.user_id into v_recipient
  from public.kc_conversation_members recipient_member
  where recipient_member.conversation_id = p_conversation_id
    and recipient_member.user_id <> v_official_owner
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
     and follower.hidden_at is null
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
  v_member_count integer;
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

  select count(*) into v_member_count
  from public.kc_conversation_members member_row
  where member_row.conversation_id = p_conversation_id;

  if v_member_count <> 2 then
    raise exception 'This Official chat must contain exactly one member and Guftin Official.'
      using errcode = '22023';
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
        and follower.hidden_at is null
    ) then
      raise exception 'This member must actively follow Guftin Official before API Communication can be enabled.'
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
  v_member_count integer;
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

  select count(*) into v_member_count
  from public.kc_conversation_members member_row
  where member_row.conversation_id = new.conversation_id;

  if v_member_count <> 2 then
    raise exception 'A Guftin Official direct chat must have exactly one recipient.'
      using errcode = '42501';
  end if;

  if new.sender_id is distinct from v_official_owner then
    raise exception 'Message sending is only available from Guftin Official.'
      using errcode = '42501';
  end if;

  select recipient_member.user_id into v_recipient
  from public.kc_conversation_members recipient_member
  where recipient_member.conversation_id = new.conversation_id
    and recipient_member.user_id <> v_official_owner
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
     and follower.hidden_at is null
    where official_channel.owner_id = v_official_owner
      and official_channel.handle = 'guftin-official'
      and official_channel.is_official = true
  ) then
    raise exception 'This member must actively follow Guftin Official before receiving messages.'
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
