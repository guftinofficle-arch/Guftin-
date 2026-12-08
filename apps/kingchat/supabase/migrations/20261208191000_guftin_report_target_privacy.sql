-- A reported account must not be able to inspect its own moderation report or evidence.
-- Reporters may see reports they submitted; the verified Official owner sees the moderation inbox.
drop policy if exists kc_spam_reports_reporter_read on public.kc_spam_reports;
create policy kc_spam_reports_reporter_read
  on public.kc_spam_reports
  for select
  to authenticated
  using (
    reporter_id = (select auth.uid())
    or private.kc_is_guftin_official_owner()
  );
