-- Expose only the minimum profile identity fields to the verified Official report inbox.
-- The private SECURITY DEFINER helper checks the Official owner and never exposes phone/about data.
create or replace function private.kc_official_report_profiles(p_user_ids uuid[])
returns table (
  id uuid,
  display_name text,
  username text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select p.id, p.display_name, p.username
  from public.kc_profiles p
  where p.id = any(coalesce(p_user_ids, array[]::uuid[]))
    and private.kc_is_guftin_official_owner()
  order by p.display_name
  limit 1000;
$function$;

revoke all on function private.kc_official_report_profiles(uuid[]) from public, anon, authenticated;
grant execute on function private.kc_official_report_profiles(uuid[]) to authenticated;

create or replace function public.kc_official_report_profiles(p_user_ids uuid[])
returns table (
  id uuid,
  display_name text,
  username text
)
language sql
stable
security invoker
set search_path = public, private, pg_temp
as $function$
  select * from private.kc_official_report_profiles(p_user_ids);
$function$;

revoke all on function public.kc_official_report_profiles(uuid[]) from public, anon, authenticated;
grant execute on function public.kc_official_report_profiles(uuid[]) to authenticated;
