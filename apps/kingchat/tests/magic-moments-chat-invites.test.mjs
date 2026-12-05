import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');

describe('Magic Moments invitation cards and room links', () => {
  it('uses the encrypted offline message queue for invitation cards', () => {
    assert.match(app, /sendMagicMomentInviteMessage/);
    assert.match(app, /queueOfflineTextMessage\(chat\.id,cardBody,chat,null\)/);
    assert.match(app, /This is not an eligible direct or group chat/);
    assert.match(app, /You are no longer a member of this chat/);
  });

  it('renders the invitation payload as a rich card with a Join Surprise action', () => {
    assert.match(app, /GUFTIN_MAGIC_MOMENT_CARD_V1:/);
    assert.match(app, /parseMagicMomentCard\(item\.body\)\?/);
    assert.match(app, /Join Surprise/);
    assert.match(app, /setPendingMagicMomentId\(parseMagicMomentCard\(item\.body\)\.momentId\)/);
  });

  it('routes a magic room URL to the Magic Moments tab and opens the selected room', () => {
    assert.match(app, /extractMagicMomentId/);
    assert.match(app, /pendingMagicMomentId/);
    assert.match(app, /initialMomentId=\{pendingMagicMomentId\}/);
    assert.match(app, /onInitialMomentHandled=\{\(\)=>setPendingMagicMomentId\(null\)\}/);
  });
});
