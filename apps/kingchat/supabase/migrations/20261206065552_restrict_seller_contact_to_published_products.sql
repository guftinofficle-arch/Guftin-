-- Restrict seller-ID contact lookup to owners of published Guftin Store products.
create or replace function public.kc_save_contact_by_user_id(p_user_id uuid)
returns table(contact_id uuid, display_name text, username text, avatar_url text)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_username text;
  v_avatar text;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'Choose another Guftin account to contact' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.kc_business_products product
    where product.owner_id = p_user_id and product.is_published = true
  ) then
    raise exception 'This account has no published Guftin Store product' using errcode = '42501';
  end if;
  select p.display_name, p.username, p.avatar_url
    into v_name, v_username, v_avatar
  from public.kc_profiles p where p.id = p_user_id limit 1;
  if not found then
    raise exception 'The product seller account could not be found' using errcode = 'P0002';
  end if;
  insert into public.kc_contacts(owner_id, contact_id)
  values (v_uid, p_user_id) on conflict do nothing;
  return query select p_user_id, coalesce(v_name, 'Guftin seller'), v_username, v_avatar;
end;
$function$;
revoke all on function public.kc_save_contact_by_user_id(uuid) from public, anon;
grant execute on function public.kc_save_contact_by_user_id(uuid) to authenticated;
