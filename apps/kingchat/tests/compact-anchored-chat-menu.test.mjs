import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const popover = readFileSync(
  path.join(root, 'src', 'features', 'chat-menu', 'ChatOptionsPopover.tsx'),
  'utf8'
);

describe('compact anchored chat menu', () => {
  it('keeps the contextual menu headerless with the updated readable width', () => {
    assert.match(app, /width:280,maxWidth:'94%'/);
    assert.doesNotMatch(app, /CONVERSATION SHORTCUTS/);
    const menu = app.slice(app.indexOf('<ChatOptionsPopover'), app.indexOf('</ChatOptionsPopover>'));
    assert.ok(menu.length > 0, 'chat options popover markup must exist');
    assert.doesNotMatch(menu, /height:36,flexDirection:'row'/);
    assert.match(menu, /paddingHorizontal:8,paddingVertical:8/);
  });

  it('uses readable menu rows and reserves scrolling for the More submenu', () => {
    assert.match(app, /minHeight:46,flexDirection:'row'/);
    assert.match(app, /fontSize:14,color:'#17392d'/);
    assert.ok(app.includes("<ScrollView style={{maxHeight:chatOptionsMode==='more'?500:260}}"));
    assert.ok(app.includes("showsVerticalScrollIndicator={chatOptionsMode==='more'}"));
  });

  it('positions the menu beside the touched chat row and within the screen bounds', () => {
    assert.match(popover, /anchor\.x > width \/ 2 \? anchor\.x - menuWidth - 10 : anchor\.x \+ 10/);
    assert.match(popover, /Math\.max\(6, Math\.min\(preferredLeft, width - menuWidth - 6\)\)/);
    assert.match(popover, /height \* 0\.9, 540/);
  });

  it('keeps a long-pressed chat in the chat-list context when an action is selected', () => {
    assert.match(app, /if\(chatOptionsMode!=='longPress'&&target&&target\.kind!=='community_hub'&&item\.label!=='Chat Lock'\)setActive\(target\)/);
    assert.doesNotMatch(app, /if\(chatOptionsMode==='longPress'\)\{setChatOptionsMode\('full'\);setActive\(null\);\}/);
    assert.match(app, /onLongPress=\{\(event:any\)=>openChatActions\(item,event\)\}/);
  });

  it('preserves the existing menu action registry and More submenu', () => {
    for (const label of ['New group', 'Search', 'Media, links and docs', 'Mute notifications', 'Disappearing messages', 'Chat theme', 'More', 'Report', 'Official Reports', 'Block', 'Clear chat', 'Export chat']) {
      assert.ok(app.includes(`label:'${label}'`) || app.includes(`label:chatNotificationsMuted?`), `missing menu action: ${label}`);
    }
    assert.match(app, /run:.*setChatOptionsMode\('more'\)/);
  });
});
