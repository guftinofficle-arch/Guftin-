import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');

describe('chat call and message selection controls', () => {
  it('shows one compact ruby-red call button that opens the three call choices', () => {
    assert.match(app, /accessibilityLabel="Call options"/);
    assert.match(app, /backgroundColor:'#c91738'.*borderRadius:22.*width:44/);
    assert.match(app, /Choose call type/);
    assert.match(app, /Voice call/);
    assert.match(app, /Video call/);
    assert.match(app, /LIVEVERSE/);
    assert.match(app, /startCall\('voice'\)/);
    assert.match(app, /startCall\('video'\)/);
    assert.match(app, /setLiveverseOpen\(true\)/);
  });

  it('keeps the call menu available in Official direct chats as well as regular chats and groups', () => {
    assert.match(app, /\\['direct','group'\\]\\.includes\\(active\\.kind\\)&&!active\\.isSelfChat\\?\\(outgoingCall\\?/);
    assert.doesNotMatch(app, /!active\\.isSelfChat&&!active\\.isOfficialDirect\\?\\(outgoingCall/);
    assert.match(app, /Choose call type/);
    assert.match(app, /Voice call/);
    assert.match(app, /Video call/);
    assert.match(app, /LIVEVERSE/);
  });

  it('shows Forward, Share and Delete actions after holding a message', () => {
    assert.match(app, /onLongPress=\{\(\)=>\{Keyboard\.dismiss\(\);setSelectedMessage\(item\);\}\}/);
    assert.match(app, />Forward<\/Text>/);
    assert.match(app, />Share<\/Text>/);
    assert.match(app, />Delete<\/Text>/);
  });

  it('places a soft-green emoji reaction strip above the selected message content', () => {
    const selection = app.indexOf('backgroundColor:\'#c9f2d5\'');
    const messageBody = app.indexOf('{item.deleted_at?<Text', selection);
    assert.ok(selection >= 0 && messageBody > selection, 'reaction strip must precede message content');
    assert.match(app, /toggleMessageReaction\(item,emoji\)/);
    assert.doesNotMatch(app, /selectedMessage\?\.id===item\.id&&!item\.pending&&!item\.deleted_at\?<View style=\{\{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:9/);
  });

  it('keeps Official Tick grant/removal in the authorized long-press chat actions', () => {
    assert.match(app, /const openChatActions=\(item:Chat\)=>\{\s*setChatOptionsMode\('longPress'\);\s*setChatOptionsTarget\(item\);\s*setChatOptionsOpen\(true\);/);
    assert.match(app, /canManageOfficialBadges&&chatOptionsChat\?\.kind==='direct'/);
    assert.match(app, /Give Official Tick/);
    assert.match(app, /Remove Official Tick/);
    assert.match(app, /onLongPress=\{\(\)=>openChatActions\(item\)\}/);
  });
});
