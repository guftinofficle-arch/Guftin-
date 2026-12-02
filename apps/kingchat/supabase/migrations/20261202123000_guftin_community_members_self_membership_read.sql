-- Preserve each member's own community membership row for the Hub,
-- while keeping the complete roster private to the community owner.
drop policy if exists kc_community_members_owner_read on public.kc_community_members;
drop policy if exists kc_community_members_owner_or_self_read on public.kc_community_members;
create policy kc_community_members_owner_or_self_read
on public.kc_community_members
for select
to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1
    from public.kc_communities c
    where c.id = kc_community_members.community_id
      and c.owner_id = (select auth.uid())
  )
);
