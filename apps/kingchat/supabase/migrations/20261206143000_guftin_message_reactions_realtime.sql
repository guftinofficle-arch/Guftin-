-- Publish message reactions so emoji counts update live in chats, groups and channels.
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
