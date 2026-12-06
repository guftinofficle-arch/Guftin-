import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');

describe('Official community ownership and first account landing', () => {
  it('removes the extra Official Broadcast inbox shortcut and helper', () => {
    assert.doesNotMatch(app, /Guftin Official Broadcast/);
    assert.doesNotMatch(app, /openOfficialBroadcastChat/);
    // The existing Official-owned channel push kind remains an internal delivery path.
    assert.match(app, /official_broadcast/);
  });

  it('shows the Guftin brand logo on the Official community tile and community header', () => {
    assert.match(app, /x\.owner_id===officialOwnerId\?<BrandLogo size=\{42\}\/>/);
    assert.match(app, /selectedCommunity\?\.owner_id===officialOwnerId\?<BrandLogo size=\{48\}\/>/);
    assert.match(app, /selectedCommunity\?\.owner_id===officialOwnerId\?<OfficialTickBadge\/>/);
  });

  it('marks only the actual Official-owned community announcement as Official', () => {
    assert.match(app, /isOfficialBadge:!!officialOwnerId&&selectedCommunity\.owner_id===officialOwnerId/);
    assert.match(app, /isOfficial:!!channel\.is_official&&channel\.owner_id===officialOwnerId/);
    assert.match(app, /channel\.is_official&&channel\.owner_id===officialOwnerId\?<OfficialTickBadge\/>/);
  });

  it('does not inherit an Official badge from the parent community onto member-created groups', () => {
    assert.match(app, /group\.kc_conversations\?\.created_by===officialOwnerId\?<OfficialTickBadge\/>/);
    assert.match(app, /isOfficialBadge:!!officialOwnerId&&group\.created_by===officialOwnerId/);
    assert.doesNotMatch(app, /selectedCommunity\?\.owner_id===officialOwnerId\|\|group\.kc_conversations/);
  });

  it('resets the selected app tab and conversation when switching accounts or signing out', () => {
    assert.match(app, /authUserIdRef\.current&&authUserIdRef\.current!==nextUserId/);
    assert.match(app, /if\(authUserIdRef\.current&&authUserIdRef\.current!==nextUserId\)\{[\s\S]*?setTab\('Chats'\);setActive\(null\)/);
    assert.match(app, /else if\(event==='SIGNED_OUT'\)\{[\s\S]*?setTab\('Chats'\);setActive\(null\)/);
  });

  it('returns to Chats after a new member completes the required profile details', () => {
    assert.match(app, /await loadProfile\(\);\s*setTab\('Chats'\);setActive\(null\);/);
  });
});
