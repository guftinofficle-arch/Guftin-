import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261205120000_guftin_official_api_communication.sql'), 'utf8');

describe('Guftin Official one-way API communication', () => {
  it('uses a centered blue tick on a white serrated seal', () => {
    const badge = app.slice(app.indexOf('function OfficialTickBadge'), app.indexOf('function GuftinApp'));
    assert.match(badge, /✹/);
    assert.match(badge, /color:'#fff'/);
    assert.match(badge, /color:'#2387e8'/);
    assert.ok(badge.includes("position:'absolute'"));
    assert.ok(badge.includes("textAlign:'center'"));
    assert.ok(badge.includes('>OFFICIAL</Text>'));
  });

  it('hides You from the default inbox and exposes it only when the account username is searched', () => {
    assert.match(app, /const ownUsernameSearchMatches/);
    assert.match(app, /profile\?\.username/);
    assert.match(app, /showSelfChatSearchResult/);
    assert.ok(app.includes("if(c.isSelfChat)return false"));
    assert.doesNotMatch(app, /\['you','u','message yourself'\]/);
  });

  it('creates an official direct conversation for existing accounts and newly registered accounts', () => {
    assert.match(migration, /add column if not exists official_api_enabled boolean not null default false/i);
    assert.match(migration, /kc_ensure_official_direct_chat/);
    assert.match(migration, /create trigger kc_seed_official_direct_chat_after_signup/i);
    assert.match(migration, /after insert on auth\.users/i);
    assert.match(migration, /lower\(u\.email\) = 'guftinofficle@gmail\.com'/i);
  });

  it('allows only the verified Official owner to toggle per-user API Communication after the user follows the Official channel', () => {
    assert.match(migration, /create or replace function public\.kc_set_official_api_communication/);
    assert.ok(migration.includes("lower(u.email) = 'guftinofficle@gmail.com'"));
    assert.ok(migration.includes("set official_api_enabled = coalesce(p_enabled, false)"));
    assert.match(migration, /kc_channels/);
    assert.match(migration, /kc_conversation_members/);
    assert.match(migration, /follow Guftin Official/i);
    assert.match(migration, /grant execute on function public\.kc_set_official_api_communication/);
  });

  it('enforces one-way sending and requires API Communication to be enabled in the database', () => {
    assert.match(migration, /drop policy if exists "members send messages and channel owners publish"/i);
    assert.match(migration, /create policy "members send messages and channel owners publish"/i);
    assert.match(migration, /official_api_enabled/);
    assert.match(migration, /sender_id/);
    assert.match(migration, /kc_messages/);
  });

  it('shows Official chats to members and exposes a sub-second long-press toggle only to the owner', () => {
    assert.match(app, /isOfficialDirect/);
    assert.match(app, /officialApiEnabled/);
    assert.match(app, /kc_set_official_api_communication/);
    assert.match(app, /API Communication/);
    assert.ok(app.includes("delayLongPress={item.isOfficialDirect&&session.user.id===officialOwnerId?450"));
  });

  it('keeps the member side read-only and hides calls and message controls', () => {
    assert.match(app, /officialReadOnly/);
    assert.match(app, /Follow Guftin Official to receive messages/);
    assert.match(app, /active\.isOfficialDirect/);
    assert.match(app, /Message sending is only available from Guftin Official/);
  });
});
