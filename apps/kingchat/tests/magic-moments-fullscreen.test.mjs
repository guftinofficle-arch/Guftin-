import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const screen = readFileSync(path.join(root, 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments full-screen Guftin layout', () => {
  it('hides the duplicate global header and bottom tab bar while Magic is open', () => {
    assert.match(app, /tab!=='Magic'\?\<View style=\{\{backgroundColor:tab==='Chats'/);
    assert.match(app, /tab!=='Magic'\?\<View style=\{\{marginHorizontal:7/);
    assert.match(app, /tab==='Magic'\?\['top','left','right','bottom'\]/);
  });

  it('removes the ad banner from the full-screen Magic page', () => {
    assert.match(app, /adsReady&&tab!=='You'&&tab!=='Magic'/);
  });

  it('uses the chat-inspired white and green palette with one internal page header', () => {
    assert.match(screen, /bg:'#f5fbf7',panel:'#ffffff',panel2:'#eaf7ef'/);
    assert.match(screen, /<StatusBar barStyle="dark-content" backgroundColor=\{colors\.bg\}\/>/);
    assert.match(screen, /Magic Moments/);
    assert.doesNotMatch(screen, /#090f2d|#121b42|#8e70ff/);
  });

  it('uses the available height for the create flow instead of a partial-height sheet', () => {
    assert.match(screen, /height:'100%'/);
    assert.doesNotMatch(screen, /maxHeight:'88%'/);
  });
});
