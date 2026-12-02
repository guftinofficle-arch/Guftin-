-- Community roster access, official-community membership protection, and logo-upload RLS.
create or replace function public.kc_list_community_members(p_community_id uuid)
returns table(user_id uuid,role text,joined_at timestamptz,username text,display_name text,avatar_url text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in is required.' using errcode='28000';
  end if;
  if not private.kc_is_community_member(p_community_id) then
    raise exception 'Join this community to view its members.' using errcode='42501';
  end if;
  return query
    select m.user_id,m.role,m.joined_at,p.username,p.display_name,p.avatar_url
    from public.kc_community_members m
    left join public.kc_profiles p on p.id=m.user_id
    where m.community_id=p_community_id
    order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end,m.joined_at asc;
end;
$$;
revoke all on function public.kc_list_community_members(uuid) from public,anon;
grant execute on function public.kc_list_community_members(uuid) to authenticated;

-- Guftin Official is auto-followed for every account and cannot be manually
-- populated through the username-add RPC.
create or replace function public.kc_add_community_member_by_username(p_community_id uuid,p_username text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_target_id uuid;
  v_username text := lower(trim(p_username));
  v_title text;
begin
  if v_actor_id is null then raise exception 'Sign in is required.' using errcode='28000'; end if;
  if not private.kc_is_community_admin(p_community_id) then
    raise exception 'Only a community owner or admin can add members.' using errcode='42501';
  end if;
  select c.title into v_title from public.kc_communities c where c.id=p_community_id;
  if lower(trim(coalesce(v_title,'')))='guftin official' then
    raise exception 'Guftin Official membership is automatic; manual member additions are disabled.' using errcode='42501';
  end if;
  if v_username !~ '^[a-z0-9_]{3,24}$' then raise exception 'Enter a valid Guftin username.' using errcode='22023'; end if;
  select p.id into v_target_id from public.kc_profiles p where lower(p.username)=v_username limit 1;
  if v_target_id is null then raise exception 'No Guftin account was found for that username.' using errcode='P0002'; end if;
  insert into public.kc_community_members(community_id,user_id,role)
    values(p_community_id,v_target_id,'member') on conflict(community_id,user_id) do nothing;
  return v_target_id;
end;
$$;
revoke all on function public.kc_add_community_member_by_username(uuid,text) from public,anon;
grant execute on function public.kc_add_community_member_by_username(uuid,text) to authenticated;

-- Explicitly allow the owner to upload only their own community-logo folder.
-- The existing chat-media self-folder policy remains in place for normal media.
drop policy if exists "community owner uploads own branding" on storage.objects;
create policy "community owner uploads own branding"
on storage.objects for insert to authenticated
with check (
  bucket_id='chat-media'
  and (storage.foldername(name))[1]=(select auth.uid())::text
  and (storage.foldername(name))[3]='community-logo'
  and exists (
    select 1 from public.kc_communities c
    where c.id=((storage.foldername(name))[2])::uuid
      and c.owner_id=(select auth.uid())
  )
);
