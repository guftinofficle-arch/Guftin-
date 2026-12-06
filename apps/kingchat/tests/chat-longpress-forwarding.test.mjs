import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');

describe('chat long-press menu and in-app forwarding', () => {
  it('opens the contextual menu from a chat long press without using the header menu mode', () => {
    assert.match(app, /const openChatActions=\(item:Chat\)=>\{\s*setChatOptionsMode\('longPress'\);\s*setChatOptionsTarget\(item\);\s*setChatOptionsOpen\(true\);/);
    assert.match(app, /onLongPress=\{\(\)=>openChatActions\(item\)\} delayLongPress=\{item\.isOfficialDirect&&session\.user\.id===officialOwnerId\?1000:canManageOfficialBadges&&item\.kind==='direct'\?1000:420\}/);
    assert.match(app, /label:'Open Chat'/);
    assert.match(app, /label:'Delete Chat'/);
  });

  it('suppresses the normal onPress callback after a long press so the chat does not open too', () => {
    assert.match(app, /const longPressTriggered=useRef\(false\)/);
    assert.match(app, /onPressIn=\{\(\)=>\{longPressTriggered\.current=false;\}\}/);
    assert.match(app, /if\(longPressTriggered\.current\)\{longPressTriggered\.current=false;return;\}/);
    assert.match(app, /onLongPress=\{\(event\)=>\{longPressTriggered\.current=true;onLongPress\?\.\(event\);\}\}/);
  });

  it('shows Official Badge only to the authorized Guftin Official owner', () => {
    assert.match(app, /canManageOfficialBadges&&chatOptionsChat\?\.kind==='direct'/);
    assert.match(app, /Give Official Tick/);
    assert.match(app, /Remove Official Tick/);
    assert.match(app, /openOfficialBadgePage\(chatOptionsChat/);
  });

  it('shows the Official chat reply permission toggle only on the owner official chat', () => {
    assert.match(app, /session\?\.user\?\.id===officialOwnerId&&chatOptionsChat\?\.isOfficialDirect/);
    assert.match(app, /Official Chat Replies · /);
    assert.match(app, /toggleOfficialApiCommunication\(chatOptionsChat\)/);
  });

  it('shows the four requested actions on Guftin Official owner direct chats', () => {
    assert.match(app, /label:'Open Chat'/);
    assert.match(app, /label:'Delete Chat'/);
    assert.match(app, /canManageOfficialBadges&&chatOptionsChat\?\.kind==='direct'&&!chatOptionsChat\?\.isSelfChat&&chatOptionsChat\?\.peerId/);
    assert.match(app, /session\?\.user\?\.id===officialOwnerId&&chatOptionsChat\?\.isOfficialDirect/);
  });

  it('opens an in-app chat picker from Forward instead of the native share sheet', () => {
    assert.match(app, /const openForwardPicker=\(item:Message\)=>/);
    assert.match(app, /const forwardMessageToChat=async\(target:Chat\)=>/);
    assert.match(app, /<Text[^>]*>Forward to<\/Text>/);
    assert.match(app, /Choose a Guftin chat or group/);
    assert.match(app, /chats\.filter\(chat=>\['direct','group'\]\.includes\(chat\.kind\)&&\(!forwardSearch\.trim\(\)/);
    assert.match(app, /target\.isOfficialDirect&&session\.user\.id!==officialOwnerId&&!target\.officialApiEnabled/);
    assert.match(app, /placeholder="Search chats\.\.\."/);
    assert.match(app, /onPress=\{\(\)=>openForwardPicker\(selectedMessage\)\}/);
    assert.match(app, /queueOfflineTextMessage\(destination\.id,forwarded,destination\)/);
  });

  it('restricts forwarding destinations to direct chats and groups and checks membership', () => {
    assert.match(app, /!\['direct','group'\]\.includes\(target\.kind\)/);
    assert.match(app, /kc_conversation_members/);
    assert.match(app, /kc_is_user_blocked/);
  });
});
