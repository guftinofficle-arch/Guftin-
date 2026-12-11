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
    assert.match(app, /tab!=='Magic'&&!\(tab==='AI'&&aiKeyboardVisible\)\?\<View style=\{\{marginHorizontal:7/);
    assert.match(app, /tab==='Magic'\?\['top','left','right','bottom'\]/);
  });

  it('removes the ad banner from the full-screen Magic page', () => {
    assert.match(app, /adsReady&&tab!=='You'&&tab!=='Magic'/);
  });

  it('uses the premium midnight purple and gold palette with one internal page header', () => {
    assert.match(screen, /bg:'#090722',panel:'#17113f',panel2:'#251b5d'/);
    assert.match(screen, /gold:'#ffd16a'/);
    assert.match(screen, /<StatusBar barStyle="light-content" backgroundColor=\{colors\.bg\}\/>/);
    assert.match(screen, /Magic Moments/);
    assert.match(screen, /const MagicMomentArtwork=/);
    assert.match(screen, /Animated\.loop\(Animated\.sequence/);
  });

  it('uses the available height for the create flow instead of a partial-height sheet', () => {
    assert.match(screen, /height:'100%'/);
    assert.doesNotMatch(screen, /maxHeight:'88%'/);
  });
});
