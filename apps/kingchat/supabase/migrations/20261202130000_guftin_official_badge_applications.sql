create table if not exists public.kc_official_badge_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_action text not null check (application_action in ('grant','revoke')),
  display_name text not null,
  username text,
  email text not null,
  avatar_path text,
  optional_phone text,
  category text not null,
  other_category text,
  verification_reference text,
  status text not null default 'pending'
    check (status in ('pending','verified_pending_badge','approved','rejected','removed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  processed_at timestamptz,
  decision_message text
);

create index if not exists kc_official_badge_applications_status_created_idx
  on public.kc_official_badge_applications(status, created_at desc);
create index if not exists kc_official_badge_applications_user_created_idx
  on public.kc_official_badge_applications(user_id, created_at desc);
create unique index if not exists kc_official_badge_applications_one_open_request_idx
  on public.kc_official_badge_applications(user_id, application_action)
  where status in ('pending','verified_pending_badge');

alter table public.kc_official_badge_applications enable row level security;
revoke all on table public.kc_official_badge_applications from public, anon, authenticated;
grant all on table public.kc_official_badge_applications to service_role;

alter table public.kc_official_badge_challenges
  add column if not exists application_id uuid
  references public.kc_official_badge_applications(id) on delete set null;
create index if not exists kc_official_badge_challenges_application_idx
  on public.kc_official_badge_challenges(application_id) where application_id is not null;

create schema if not exists private;
create or replace function private.kc_lock_verified_profile_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (
    new.display_name is distinct from old.display_name
    or new.avatar_url is distinct from old.avatar_url
    or new.username is distinct from old.username
  ) and exists (
    select 1 from public.kc_official_badges b
    where b.user_id = old.id and b.revoked_at is null
  ) then
    raise exception 'Your profile name, username and photo are locked while your Official badge is active. Request badge removal first.';
  end if;
  return new;
end;
$$;

drop trigger if exists kc_lock_verified_profile_identity on public.kc_profiles;
create trigger kc_lock_verified_profile_identity
before update of display_name, avatar_url, username on public.kc_profiles
for each row execute function private.kc_lock_verified_profile_identity();
