import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');
const migration = readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261129154457_guftin_message_fast_device_roster_and_receipt_realtime.sql'),
  'utf8'
);

describe('Guftin fast chat message delivery', () => {
  it('shows a local queued message before starting background delivery', () => {
    const start = app.indexOf('const sendMessage=async');
    const end = app.indexOf('const flushPendingMessages=useCallback', start);
    assert.ok(start >= 0 && end > start);
    const sender = app.slice(start, end);
    assert.ok(sender.indexOf('await queueOfflineTextMessage') >= 0);
    assert.ok(sender.indexOf('await queueOfflineTextMessage') < sender.indexOf('flushPendingMessagesRef.current?.()'));
    assert.ok(app.includes("setMessages(prev=>({...prev,[conversationId]:["));
    assert.ok(app.includes("optimistic"));
  });

  it('loads the conversation device roster through one membership-scoped RPC', () => {
    assert.match(app, /kc_get_conversation_e2ee_devices/);
    const start = app.indexOf('const flushPendingMessages=useCallback');
    const end = app.indexOf('flushPendingMessagesRef.current=flushPendingMessages', start);
    const flush = app.slice(start, end);
    assert.match(flush, /getConversationE2eeRoster\(pending\.conversation_id\)/);
    assert.doesNotMatch(flush, /from\('kc_conversation_members'\)/);
    assert.doesNotMatch(flush, /from\('kc_e2ee_devices'\)/);
    assert.match(app, /conversationE2eeRosterCache\.current\.set/);
  });

  it('immediately drains messages added while another queue flush is active', () => {
    assert.match(app, /if\(flushingPendingMessages\.current\)\{flushPendingMessagesAgain\.current=true;return;\}/);
    assert.match(app, /if\(flushPendingMessagesAgain\.current\)[\s\S]*flushPendingMessagesRef\.current\?\.\(false\)/);
  });

  it('updates delivery ticks as soon as the recipient receipt arrives over Realtime', () => {
    assert.match(app, /event:'INSERT',schema:'public',table:'kc_message_receipts'/);
    assert.match(app, /setDeliveredByMessage\(prev=>\(\{\.\.\.prev,\[receipt\.message_id\]/);
    assert.match(app, /✓✓ Delivered/);
    assert.match(app, /✓✓ Read/);
  });

  it('keeps the send icon visible for direct and group chats instead of showing a blocking spinner', () => {
    assert.match(app, /sending&&\(active\.kind==='channel'\|\|active\.kind==='announcement'\)\?<GuftinLoader/);
    assert.match(app, /isOnline\?' · Sending…':' · Queued offline'/);
  });

  it('keeps the roster RPC invoker-scoped and publishes delivery receipts only', () => {
    assert.match(migration, /security invoker/i);
    assert.doesNotMatch(migration, /security definer/i);
    assert.match(migration, /auth\.uid\(\)/);
    assert.match(migration, /kc_conversation_members/);
    assert.match(migration, /revoke all on function public\.kc_get_conversation_e2ee_devices/);
    assert.match(migration, /grant execute on function public\.kc_get_conversation_e2ee_devices[\s\S]*to authenticated/i);
    assert.match(migration, /alter publication supabase_realtime add table public\.kc_message_receipts/i);
  });
});
