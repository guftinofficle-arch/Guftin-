import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments Memory Capsule', () => {
  it('opens a dedicated Memory Capsule introduction with a Create Capsule action', () => {
    assert.match(screen, /capsuleIntroOpen\?\<ScrollView/);
    assert.match(screen, /Memory Capsule/);
    assert.match(screen, /Create Capsule/);
    assert.match(screen, /setCapsuleIntroOpen\(true\)/);
  });

  it('creates a named album with a description and optional friend invitations', () => {
    assert.match(screen, /CAPSULE NAME/);
    assert.match(screen, /ALBUM DESCRIPTION/);
    assert.match(screen, /INVITE FRIENDS TO CONTRIBUTE/);
    assert.match(screen, /addCapsuleInvitee/);
    assert.match(screen, /setCapsuleInvitees\(current=>\[\.\.\.current,profile\]\)/);
    assert.match(screen, /capsuleInvitees\.map/);
  });

  it('stores invitees as contributors and sends them an invitation notification', () => {
    assert.match(screen, /kind==='capsule'\?capsuleInvitees/);
    assert.match(screen, /role:kind==='birthday'\|\|kind==='capsule'\?'contributor':'recipient'/);
    assert.match(screen, /A Memory Capsule invitation/);
    assert.match(screen, /add photos, videos and written memories/);
  });

  it('supports adding written memories and uploading photos or videos after creation', () => {
    assert.match(screen, /ADD A MEMORY/);
    assert.match(screen, /addText/);
    assert.match(screen, /Photo \/ Video/);
    assert.match(screen, /asset\.type==='video'\?'video':'image'/);
    assert.match(screen, /item\.item_type==='video'/);
    assert.match(screen, /useNativeControls/);
  });

  it('allows capsule members to add contributors with contributor permissions', () => {
    assert.match(screen, /selected\.kind==='capsule'\?'contributor'/);
  });
});
