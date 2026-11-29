-- Community communication hub: owner-only announcements and private member rosters.
alter table public.kc_communities add column if not exists logo_path text;

create or replace function public.kc_list_community_members(p_community_id uuid)
returns table(user_id uuid,role text,joined_at timestamptz,username text,display_name text,avatar_url text)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in is required.' using errcode='28000'; end if;
  if not exists(select 1 from public.kc_communities c where c.id=p_community_id and c.owner_id=auth.uid()) then
    raise exception 'Only the community owner can view the community member list.' using errcode='42501';
  end if;
  return query
    select m.user_id,m.role,m.joined_at,p.username,p.display_name,p.avatar_url
    from public.kc_community_members m
    left join public.kc_profiles p on p.id=m.user_id
    where m.community_id=p_community_id
    order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end,m.joined_at asc;
end; $$;
revoke all on function public.kc_list_community_members(uuid) from public,anon;
grant execute on function public.kc_list_community_members(uuid) to authenticated;

create or replace function private.kc_enforce_community_announcement_sender()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_community_id uuid; v_owner_id uuid;
begin
  select a.community_id,c.owner_id into v_community_id,v_owner_id
  from public.kc_community_announcements a
  join public.kc_communities c on c.id=a.community_id
  where a.conversation_id=new.conversation_id;
  if v_community_id is not null then
    if auth.uid() is null or new.sender_id is distinct from auth.uid() or auth.uid() is distinct from v_owner_id then
      raise exception 'Only the community owner can publish announcements.' using errcode='42501';
    end if;
  end if;
  return new;
end; $$;
revoke all on function private.kc_enforce_community_announcement_sender() from public,anon,authenticated;
drop trigger if exists kc_community_announcement_message_guard on public.kc_messages;
create trigger kc_community_announcement_message_guard before insert on public.kc_messages
for each row execute function private.kc_enforce_community_announcement_sender();

-- Any community member may create a group inside the community. Group participants
-- must still be contacts selected by the creator; group ownership remains with creator.
create or replace function public.kc_create_community_group(p_community_id uuid,p_title text,p_member_ids uuid[] default '{}'::uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  v_title text := left(trim(coalesce(p_title,'')),60);
  v_members uuid[];
  v_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in is required.'; end if;
  if not private.kc_is_community_member(p_community_id) then
    raise exception 'Join this community before creating a group.' using errcode='42501';
  end if;
  if length(v_title)<2 then raise exception 'Group name must contain at least 2 characters.'; end if;
  select coalesce(array_agg(distinct member_id),'{}'::uuid[]) into v_members
  from unnest(coalesce(p_member_ids,'{}'::uuid[])) as member_id
  where member_id is not null and member_id<>auth.uid();
  v_count:=coalesce(array_length(v_members,1),0);
  if v_count<1 then raise exception 'Select at least one contact to create a group.'; end if;
  if v_count>49 then raise exception 'A group can contain up to 50 members including you.'; end if;
  if exists(select 1 from unnest(v_members) as selected_id where not exists(
    select 1 from public.kc_contacts c where c.owner_id=auth.uid() and c.contact_id=selected_id
  )) then raise exception 'Groups can only include contacts you have added.'; end if;
  insert into public.kc_conversations(kind,title,created_by) values('group',v_title,auth.uid()) returning id into v_id;
  insert into public.kc_conversation_members(conversation_id,user_id,role) values(v_id,auth.uid(),'owner');
  insert into public.kc_conversation_members(conversation_id,user_id,role)
    select v_id,member_id,'member' from unnest(v_members) as member_id;
  insert into public.kc_community_groups(community_id,conversation_id,added_by)
    values(p_community_id,v_id,auth.uid());
  return v_id;
end; $$;
revoke all on function public.kc_create_community_group(uuid,text,uuid[]) from public,anon;
grant execute on function public.kc_create_community_group(uuid,text,uuid[]) to authenticated;


create or replace function public.kc_update_community_branding(p_community_id uuid,p_title text,p_logo_path text default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_owner_id uuid; v_title text:=left(trim(coalesce(p_title,'')),80);
begin
  if auth.uid() is null then raise exception 'Sign in is required.' using errcode='28000'; end if;
  select owner_id into v_owner_id from public.kc_communities where id=p_community_id for update;
  if v_owner_id is distinct from auth.uid() then raise exception 'Only the community owner can change its name or logo.' using errcode='42501'; end if;
  if length(v_title)<2 then raise exception 'Community name must contain at least 2 characters.' using errcode='22023'; end if;
  update public.kc_communities set title=v_title,logo_path=case when p_logo_path is null then logo_path else p_logo_path end,updated_at=now()
  where id=p_community_id;
end; $$;
revoke all on function public.kc_update_community_branding(uuid,text,text) from public,anon;
grant execute on function public.kc_update_community_branding(uuid,text,text) to authenticated;
