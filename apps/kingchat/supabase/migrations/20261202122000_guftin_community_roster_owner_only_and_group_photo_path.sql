-- Expose community member identities only to the community owner.
-- Keep community groups and announcements readable to all community members.
create or replace function public.kc_list_community_members(p_community_id uuid)
returns table(
  user_id uuid,
  role text,
  joined_at timestamptz,
  username text,
  display_name text,
  avatar_url text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in is required.' using errcode='28000';
  end if;

  if not exists (
    select 1
    from public.kc_communities c
    where c.id = p_community_id
      and c.owner_id = (select auth.uid())
  ) then
    raise exception 'Only the community owner can view the member list.' using errcode='42501';
  end if;

  return query
    select m.user_id, m.role, m.joined_at, p.username, p.display_name, p.avatar_url
    from public.kc_community_members m
    left join public.kc_profiles p on p.id = m.user_id
    where m.community_id = p_community_id
    order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.joined_at asc;
end;
$$;

revoke all on function public.kc_list_community_members(uuid) from public, anon;
grant execute on function public.kc_list_community_members(uuid) to authenticated;

-- The table itself is also queried through the Data API, so tighten its RLS
-- policy as well as the RPC. This prevents non-owners bypassing the UI.
drop policy if exists kc_community_members_read on public.kc_community_members;
drop policy if exists kc_community_members_owner_read on public.kc_community_members;
create policy kc_community_members_owner_read
on public.kc_community_members
for select
to authenticated
using (
  exists (
    select 1
    from public.kc_communities c
    where c.id = kc_community_members.community_id
      and c.owner_id = (select auth.uid())
  )
);

-- Group images use the layout expected by the existing chat-media policies:
-- <user-id>/<conversation-uuid>/groups/<filename>.
-- The Android client now follows this path; no broad Storage policy is added.
