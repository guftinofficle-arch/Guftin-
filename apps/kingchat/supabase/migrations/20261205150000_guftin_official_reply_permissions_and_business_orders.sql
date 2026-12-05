-- Invert Official API Communication into a per-recipient reply permission.
-- Guftin Official may always send; the recipient may reply only when enabled.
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
    join public.kc_conversation_members official_member
      on official_member.conversation_id = c.id
     and official_member.user_id = v_official_owner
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

  if v_member_count <> 2 then
    return false;
  end if;

  -- Official always has outbound permission, regardless of the reply toggle.
  if p_sender_id = v_official_owner then
    return true;
  end if;

  -- Only the single other participant may reply, and only while enabled.
  return exists (
    select 1
    from public.kc_conversation_members recipient_member
    where recipient_member.conversation_id = p_conversation_id
      and recipient_member.user_id = p_sender_id
      and recipient_member.user_id <> v_official_owner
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
    raise exception 'Only the Guftin Official account can change member reply permission.'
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

-- The trigger is a second authorization layer for inserts that might not pass
-- through the mobile client's sendMessage() path.
create or replace function private.kc_guard_official_api_message_sender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_official_owner uuid;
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
    raise exception 'A Guftin Official direct chat must contain exactly one recipient.'
      using errcode = '42501';
  end if;

  -- The verified Official account can always send to the member.
  if new.sender_id = v_official_owner then
    return new;
  end if;

  -- The recipient can reply only when Official has enabled this member.
  if exists (
    select 1
    from public.kc_conversation_members recipient_member
    where recipient_member.conversation_id = new.conversation_id
      and recipient_member.user_id = new.sender_id
      and recipient_member.user_id <> v_official_owner
      and recipient_member.official_api_enabled = true
  ) then
    return new;
  end if;

  raise exception 'Replies are OFF for this account. Guftin Official has not enabled replies.'
    using errcode = '42501';
end;
$function$;

revoke all on function private.kc_guard_official_api_message_sender()
  from public, anon, authenticated;

drop table if exists public.kc_business_orders cascade;
create table public.kc_business_orders (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references auth.users(id) on delete cascade,
  seller_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid references public.kc_business_products(id) on delete set null,
  product_title text not null,
  quantity integer not null check (quantity between 1 and 99),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  total_price numeric(12,2) not null check (total_price >= 0),
  currency_code text not null default 'PKR' check (currency_code ~ '^[A-Z]{3}$'),
  status text not null default 'pending'
    check (status in ('pending','accepted','rejected','completed','cancelled')),
  created_at timestamptz not null default now()
);

create index kc_business_orders_buyer_created_idx
  on public.kc_business_orders(buyer_id, created_at desc);
create index kc_business_orders_seller_created_idx
  on public.kc_business_orders(seller_id, created_at desc);
create index kc_business_orders_product_id_idx
  on public.kc_business_orders(product_id);

alter table public.kc_business_orders enable row level security;
revoke all on table public.kc_business_orders from public, anon, authenticated;
grant select on table public.kc_business_orders to authenticated;

create policy kc_business_orders_buyer_or_seller_read
on public.kc_business_orders
for select
to authenticated
using (
  buyer_id = (select auth.uid())
  or seller_id = (select auth.uid())
);

create or replace function public.kc_place_business_order(
  p_product_id uuid,
  p_quantity integer default 1
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_buyer uuid := auth.uid();
  v_product public.kc_business_products%rowtype;
  v_order_id uuid;
begin
  if v_buyer is null then
    raise exception 'Sign in before placing an order.' using errcode = '28000';
  end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > 99 then
    raise exception 'Order quantity must be between 1 and 99.'
      using errcode = '22023';
  end if;

  select * into v_product
  from public.kc_business_products
  where id = p_product_id
    and is_published = true
    and availability = 'available'
  for update;

  if not found then
    raise exception 'This product is unavailable or no longer published.'
      using errcode = 'P0002';
  end if;

  if v_product.owner_id = v_buyer then
    raise exception 'You cannot place an order from your own store.'
      using errcode = '22023';
  end if;

  insert into public.kc_business_orders(
    buyer_id, seller_id, product_id, product_title, quantity,
    unit_price, total_price, currency_code
  )
  values(
    v_buyer, v_product.owner_id, v_product.id, v_product.title, p_quantity,
    v_product.price, v_product.price * p_quantity,
    coalesce(v_product.currency_code, 'PKR')
  )
  returning id into v_order_id;

  return v_order_id;
end;
$function$;

revoke all on function public.kc_place_business_order(uuid, integer)
  from public, anon;
grant execute on function public.kc_place_business_order(uuid, integer)
  to authenticated;
