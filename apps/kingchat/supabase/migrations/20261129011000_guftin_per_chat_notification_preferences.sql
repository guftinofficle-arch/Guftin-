-- Persist per-conversation notification preferences with member-scoped RLS.
create table if not exists public.kc_chat_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.kc_conversations(id) on delete cascade,
  notifications_enabled boolean not null default true,
  sound_key text not null default 'default'
    check(sound_key in ('default','soft','bright','chime','silent')),
  vibration_enabled boolean not null default true,
  show_preview boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,conversation_id),
  check(public.kc_is_conversation_member(conversation_id))
);
create index if not exists kc_chat_preferences_conversation_user_idx
  on public.kc_chat_preferences(conversation_id,user_id);
alter table public.kc_chat_preferences enable row level security;
drop policy if exists kc_chat_preferences_owner_select on public.kc_chat_preferences;
create policy kc_chat_preferences_owner_select on public.kc_chat_preferences
 for select to authenticated using(user_id=(select auth.uid()) and public.kc_is_conversation_member(conversation_id));
drop policy if exists kc_chat_preferences_owner_insert on public.kc_chat_preferences;
create policy kc_chat_preferences_owner_insert on public.kc_chat_preferences
 for insert to authenticated with check(user_id=(select auth.uid()) and public.kc_is_conversation_member(conversation_id));
drop policy if exists kc_chat_preferences_owner_update on public.kc_chat_preferences;
create policy kc_chat_preferences_owner_update on public.kc_chat_preferences
 for update to authenticated using(user_id=(select auth.uid()) and public.kc_is_conversation_member(conversation_id))
 with check(user_id=(select auth.uid()) and public.kc_is_conversation_member(conversation_id));
drop policy if exists kc_chat_preferences_owner_delete on public.kc_chat_preferences;
create policy kc_chat_preferences_owner_delete on public.kc_chat_preferences
 for delete to authenticated using(user_id=(select auth.uid()) and public.kc_is_conversation_member(conversation_id));
grant select,insert,update,delete on public.kc_chat_preferences to authenticated;
