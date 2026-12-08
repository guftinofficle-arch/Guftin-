import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261205090000_guftin_self_chat_and_official_owner_badge.sql'), 'utf8');

describe('Guftin You chat and Official identity badge', () => {
  it('creates one private self chat per signed-in user using an authenticated RPC', () => {
    assert.match(migration, /add column if not exists is_self boolean not null default false/i);
    assert.match(migration, /kc_one_self_conversation_per_owner/);
    assert.match(migration, /create or replace function public\.kc_start_self_conversation\(\)/);
    assert.match(migration, /v_uid uuid := auth\.uid\(\)/);
    assert.match(migration, /pg_advisory_xact_lock/);
    assert.match(migration, /grant execute on function public\.kc_start_self_conversation\(\)\s+to authenticated/i);
    assert.match(migration, /revoke all on function public\.kc_start_self_conversation\(\) from public, anon/i);
  });

  it('prevents other members from joining a personal You conversation', () => {
    assert.match(migration, /kc_guard_self_chat_membership/);
    assert.match(migration, /new\.user_id <> v_owner/);
    assert.match(migration, /A personal You chat can only belong to its owner/);
  });

  it('shows You only when the signed-in user searches their own username', () => {
    assert.ok(app.includes("const openSelfChat=async()=>"));
    assert.ok(app.includes("supabase.rpc('kc_start_self_conversation')"));
    assert.match(app, /name:'You'/);
    assert.match(app, /isSelfChat:true/);
    assert.match(app, /const ownUsernameSearchMatches/);
    assert.match(app, /showSelfChatSearchResult/);
    assert.ok(app.includes("String(profile.username).toLowerCase().includes(selfChatSearchQuery)"));
    assert.ok(app.includes("if(c.isSelfChat)return false"));
    assert.match(app, /isSelfChat===true/);
  });

  it('keeps self chat available for text and media but does not offer calls', () => {
    assert.match(app, /if\(active\.isSelfChat\)\{Alert\.alert\('Calling unavailable'/);
    assert.match(app, /const sendMessage=async/);
    assert.match(app, /queueOfflineTextMessage/);
    assert.match(app, /E2EE_PREFIX/);
    assert.match(app, /active\.kind!=='announcement'\?<Btn disabled=\{mediaPreparing\} onPress=\{\(\)=>setAttachmentTrayOpen/);
    assert.match(app, /\['direct','group'\]\.includes\(active\.kind\)&&!active\.isSelfChat/);
    assert.match(app, /const sendPhotosVideos=async/);
  });

  it('renders the branded green serrated motif, blue tick and blue Official label', () => {
    assert.match(app, /function OfficialTickBadge/);
    assert.match(app, /color:'#fff'/);
    assert.match(app, /textAlign:'center'/);
    assert.match(app, /color:'#2387e8'/);
    assert.match(app, /}>OFFICIAL<\/Text>/);
  });

  it('marks the verified Guftin Official account and its owned content from the owner record', () => {
    assert.match(migration, /handle = 'guftin-official'/);
    assert.match(migration, /lower\(u\.email\) = 'guftinofficle@gmail\.com'/);
    assert.match(app, /setOfficialOwnerId\(ownerResult\.data\?\.owner_id/);
    assert.match(app, /isOfficialBadge:\(isSelfChat&&session\.user\.id===officialOwnerId\)/);
    assert.match(app, /community\.owner_id===officialOwnerId/);
    assert.match(app, /ownerId===officialOwnerId\?'Guftin Official Store'/);
    assert.match(app, /if\(officialOwnerId\)ownerId=officialOwnerId/);
    assert.match(app, /Legacy individual-store links resolve to the single Guftin Official marketplace/);
    assert.match(app, /selectedBusinessStore\?\.user_id===officialOwnerId\?<OfficialTickBadge/);
  });
});
