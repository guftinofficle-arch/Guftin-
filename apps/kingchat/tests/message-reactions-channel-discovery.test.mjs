import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');
const baseMigration = readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261128150000_guftin_chat_experience.sql'),
  'utf8'
);
const realtimeMigration = readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261206143000_guftin_message_reactions_realtime.sql'),
  'utf8'
);

describe('Guftin message reactions and channel discovery', () => {
  it('supports emoji reactions on direct, group and channel messages', () => {
    assert.ok(app.includes('selectedMessage?.id===item.id&&!item.pending&&!item.deleted_at?<View') && app.includes('MESSAGE_REACTION_CHOICES.map(emoji=>'));
    assert.match(app, /from\('kc_message_reactions'\)\.insert/);
    assert.match(app, /from\('kc_message_reactions'\)\.delete/);
    assert.match(app, /toggleMessageReaction\(item,emoji\)/);
    assert.match(baseMigration, /kc_message_reactions/);
    assert.match(baseMigration, /kc_is_conversation_member\(conversation_id\)/);
    assert.match(baseMigration, /unique\(message_id,user_id,reaction\)/);
  });

  it('publishes reaction inserts and deletes through Supabase Realtime', () => {
    assert.match(app, /table:'kc_message_reactions'/);
    assert.match(app, /setMessageReactions\(grouped\)/);
    assert.match(realtimeMigration, /alter publication supabase_realtime add table public\.kc_message_reactions/i);
  });

  it('shows message reactions below the bubble and moves actions into the selected-message header', () => {
    assert.match(app, /onLongPress=\{\(\)=>setSelectedMessage\(item\)\}/);
    assert.match(app, /selectedMessage\\?\\.id===item\\.id&&!item\\.pending&&!item\\.deleted_at\\?<View[^\\n]*MESSAGE_REACTION_CHOICES/);
    assert.match(app, /selectedMessage\?<><Btn/);
    assert.match(app, /onPress=\{\(\)=>setForwardPickerOpen\(true\)\}/);
    assert.match(app, /onPress=\{\(\)=>void shareSelectedMessage\(\)\}/);
    assert.match(app, /void deleteMessage\(target\)/);
    assert.match(app, /Forward to chat/);
  });

  it('keeps owner channels, followed channels and a small public discovery list separate', () => {
    assert.match(app, /Your channels/);
    assert.match(app, /Following/);
    assert.match(app, /Discover public channels/);
    assert.match(app, /publicChannels\.slice\(0,6\)/);
    const channelSection = app.slice(app.indexOf('Channels</Text>'), app.indexOf('Explore stores and communities'));
    assert.equal(channelSection.includes('>Open</Text>'), false);
  });

  it('searches the server-side public channel catalogue rather than only the first loaded page', () => {
    assert.match(app, /from\('kc_channels'\)\.select\('conversation_id,owner_id,title,handle,description,logo_path,invite_code,is_public,is_official,is_verified,created_at'\)\.eq\('is_public',true\)/);
    assert.match(app, /handle\.ilike\./);
    assert.match(app, /limit\(100\)/);
    assert.match(app, /Search all public channels/);
  });
});
