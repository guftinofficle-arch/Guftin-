create table if not exists public.kc_official_badges (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid not null references auth.users(id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists kc_official_badges_active_idx
  on public.kc_official_badges(user_id) where revoked_at is null;

alter table public.kc_official_badges enable row level security;
revoke all on table public.kc_official_badges from public, anon, authenticated;
grant select (user_id, granted_at) on table public.kc_official_badges to authenticated;
grant all on table public.kc_official_badges to service_role;

drop policy if exists kc_official_badges_read_active on public.kc_official_badges;
create policy kc_official_badges_read_active
  on public.kc_official_badges
  for select to authenticated
  using (revoked_at is null);

create table if not exists public.kc_official_badge_challenges (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('grant','revoke')),
  target_name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  used_at timestamptz
);

create index if not exists kc_official_badge_challenges_owner_created_idx
  on public.kc_official_badge_challenges(requested_by, created_at desc);

alter table public.kc_official_badge_challenges enable row level security;
revoke all on table public.kc_official_badge_challenges from public, anon, authenticated;
grant all on table public.kc_official_badge_challenges to service_role;
