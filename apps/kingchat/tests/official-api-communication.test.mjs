import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261205150000_guftin_official_reply_permissions_and_business_orders.sql'), 'utf8');

describe('Guftin Official direct messaging and global broadcast', () => {
  it('keeps the Official Tick as a centered blue tick on a white serrated seal', () => {
    const badge = app.slice(app.indexOf('function OfficialTickBadge'), app.indexOf('function GuftinApp'));
    assert.match(badge, /✹/);
    assert.match(badge, /color:'#fff'/);
    assert.match(badge, /color:'#2387e8'/);
    assert.ok(badge.includes("position:'absolute'"));
    assert.ok(badge.includes("textAlign:'center'"));
    assert.ok(badge.includes('>OFFICIAL</Text>'));
  });

  it('keeps the self-chat hidden by default and searchable', () => {
    assert.match(app, /showSelfChatSearchResult/);
    assert.match(app, /openSelfChat/);
    assert.ok(app.includes("if(c.isSelfChat)return false"));
  });

  it('removes the separate Broadcast inbox entry and keeps Official publishing in Community Announcements', () => {
    assert.doesNotMatch(app, /Guftin Official Broadcast/);
    assert.doesNotMatch(app, /openOfficialBroadcastChat/);
    assert.doesNotMatch(app, /official_broadcast/);
    assert.match(app, /const openCommunityAnnouncement=async/);
    assert.match(app, /kind:'announcement'/);
    assert.match(app, /isOfficialBadge:officialCommunity/);
    assert.match(app, /Only the community owner can publish here/);
  });

  it('lets Official always send privately while a recipient can reply only when that member toggle is ON', () => {
    assert.ok(app.includes('active.isOfficialDirect&&session.user.id!==officialOwnerId&&!active.officialApiEnabled'));
    assert.match(app, /ON — This member can now reply to Guftin Official/);
    assert.match(app, /OFF — This member cannot reply to Guftin Official/);
    assert.match(app, /officialReadOnly/);
    assert.match(app, /Replies are OFF for this account/);
  });

  it('keeps Official Tick grant and API Communication settings on one-second chat long press', () => {
    assert.match(app, /Give Official badge/);
    assert.match(app, /Remove Official badge/);
    assert.match(app, /kc_set_official_api_communication/);
    assert.ok(app.includes("delayLongPress={item.isOfficialDirect&&session.user.id===officialOwnerId?1000:canManageOfficialBadges&&item.kind==='direct'?1000:420}"));
  });

  it('enforces Official outbound and per-member inbound permissions in the database trigger and RLS helper', () => {
    assert.match(migration, /create or replace function public\.kc_official_api_can_send/);
    assert.match(migration, /if p_sender_id = v_official_owner then\s+return true/i);
    assert.match(migration, /recipient_member\.official_api_enabled = true/i);
    assert.match(migration, /create or replace function public\.kc_set_official_api_communication/);
    assert.match(migration, /create or replace function private\.kc_guard_official_api_message_sender/);
    assert.match(migration, /Replies are OFF for this account/i);
    assert.doesNotMatch(migration, /must actively follow Guftin Official before/i);
  });
});
