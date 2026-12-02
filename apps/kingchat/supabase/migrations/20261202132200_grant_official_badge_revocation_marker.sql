-- The profile-lock trigger runs as the profile updater and must be able to
-- read the revocation marker. RLS still exposes only active badge rows.
grant select (revoked_at) on table public.kc_official_badges to authenticated;
