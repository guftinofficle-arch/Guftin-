-- Create secure per-message emoji reactions and publish changes to Supabase Realtime.
create table if not exists public.kc_message_reactions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.kc_conversations(id) on delete cascade,
  message_id uuid not null references public.kc_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reaction text not null check (reaction in ('❤️','😂','👍','😮','🔥','👏','🎉','✨','🥳','💯')),
  created_at timestamptz not null default now(),
  unique(message_id,user_id,reaction)
);
create index if not exists kc_message_reactions_message_idx
  on public.kc_message_reactions(conversation_id,message_id,created_at);

alter table public.kc_message_reactions enable row level security;
drop policy if exists kc_message_reactions_member_read on public.kc_message_reactions;
create policy kc_message_reactions_member_read on public.kc_message_reactions
  for select to authenticated
  using (public.kc_is_conversation_member(conversation_id));
drop policy if exists kc_message_reactions_member_insert on public.kc_message_reactions;
create policy kc_message_reactions_member_insert on public.kc_message_reactions
  for insert to authenticated
  with check (
    user_id=(select auth.uid())
    and public.kc_is_conversation_member(conversation_id)
    and exists (
      select 1 from public.kc_messages m
      where m.id=message_id and m.conversation_id=kc_message_reactions.conversation_id
    )
  );
drop policy if exists kc_message_reactions_self_delete on public.kc_message_reactions;
create policy kc_message_reactions_self_delete on public.kc_message_reactions
  for delete to authenticated
  using (user_id=(select auth.uid()) and public.kc_is_conversation_member(conversation_id));
grant select,insert,delete on public.kc_message_reactions to authenticated;

do $migration$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname='supabase_realtime'
         and schemaname='public'
         and tablename='kc_message_reactions'
     ) then
    alter publication supabase_realtime add table public.kc_message_reactions;
  end if;
end;
$migration$;
