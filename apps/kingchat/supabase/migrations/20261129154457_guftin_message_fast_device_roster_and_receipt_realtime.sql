-- Reduce chat-send round trips while preserving conversation membership RLS.
-- SECURITY INVOKER ensures the caller's existing table grants and RLS policies apply.
create or replace function public.kc_get_conversation_e2ee_devices(p_conversation_id uuid)
returns table(member_user_id uuid, device_id uuid, public_key text)
language sql
stable
security invoker
set search_path = ''
as $function$
  select member.user_id as member_user_id,
         device.id as device_id,
         device.public_key as public_key
  from public.kc_conversation_members as member
  left join public.kc_e2ee_devices as device
    on device.user_id = member.user_id
   and device.revoked_at is null
  where member.conversation_id = p_conversation_id
    and exists (
      select 1
      from public.kc_conversation_members as self_member
      where self_member.conversation_id = p_conversation_id
        and self_member.user_id = (select auth.uid())
    )
  order by member.user_id, device.created_at;
$function$;

revoke all on function public.kc_get_conversation_e2ee_devices(uuid) from public;
revoke execute on function public.kc_get_conversation_e2ee_devices(uuid) from anon;
grant execute on function public.kc_get_conversation_e2ee_devices(uuid) to authenticated;

-- Let the sender's open chat update the Delivered tick immediately.
do $migration$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'kc_message_receipts'
  ) then
    alter publication supabase_realtime add table public.kc_message_receipts;
  end if;
end;
$migration$;
