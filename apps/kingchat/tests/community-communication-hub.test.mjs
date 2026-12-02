import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261129100000_community_communication_privacy_and_controls.sql'), 'utf8');
const latestCommunityMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202090000_guftin_community_roster_official_and_logo_rls.sql'), 'utf8');

describe('Guftin community communication hub', () => {
  it('shows one Guftin Communication entry and keeps announcement/group chats inside the hub', () => {
    assert.match(app, /kind:'community_hub'/);
    assert.match(app, /name:'Guftin Communication'/);
    assert.match(app, /hiddenCommunityConversationIds/);
    assert.match(app, /openCommunityAnnouncement/);
  });

  it('allows every community member to create a community group using their own contacts', () => {
    assert.match(app, /await loadGroupContacts\(\);/);
    assert.match(app, /Create group/);
    assert.match(migration, /private\.kc_is_community_member\(p_community_id\)/);
    assert.match(migration, /kc_create_community_group/);
  });

  it('restricts announcement posting to the community owner at UI and database layers', () => {
    assert.match(app, /const canPost=selectedCommunity\.role==='owner'/);
    assert.match(app, /Only the community owner can post announcements/);
    assert.match(migration, /Only the community owner can publish announcements/);
    assert.match(migration, /auth\.uid\(\) is distinct from v_owner_id/);
  });

  it('shows the community member directory to members and disables manual Guftin Official additions', () => {
    assert.match(latestCommunityMigration, /private\.kc_is_community_member\(p_community_id\)/);
    assert.match(latestCommunityMigration, /manual member additions are disabled/);
    assert.match(latestCommunityMigration, /community owner uploads own branding/);
    assert.match(app, /Members \(/);
    assert.match(app, /guftin official/);
  });

  it('supports owner-controlled community name and logo updates plus existing group branding controls', () => {
    assert.match(app, /kc_update_community_branding/);
    assert.match(app, /Change community logo/);
    assert.match(app, /kc_update_group_details/);
    assert.match(app, /Change group logo \/ photo/);
    assert.match(migration, /kc_update_community_branding/);
  });
});
