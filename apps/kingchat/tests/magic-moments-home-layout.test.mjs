import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const screen = readFileSync(path.join(root, 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments home layout', () => {
  it('uses a compact header and a prominent Create a Moment action', () => {
    assert.match(screen, /minHeight:54/);
    assert.match(screen, /Create a Moment/);
    assert.match(screen, /Worth Keeping/);
    assert.match(screen, /Start Creating/);
  });

  it('shows all six moment types as a premium three-column card grid', () => {
    for (const title of ['Magic Birthday', 'Memory Capsule', 'Future Message', 'Secret Surprise', 'Together Moments', 'Friendship Anniversary']) {
      assert.ok(screen.includes("title:'" + title + "'"), 'Missing moment type: ' + title);
    }
    assert.match(screen, /flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between'/);
    assert.match(screen, /width:'48\.3%'/);
  });

  it('provides the three home tabs and bottom navigation for Chats, Magic and Profile', () => {
    assert.match(screen, /Magic Moments/);
    assert.match(screen, /My Creations/);
    assert.match(screen, /Templates/);
    assert.match(screen, />Chats</);
    assert.match(screen, />Magic</);
    assert.match(screen, />Profile</);
    assert.match(app, /onOpenProfile=\{\(\)=>setTab\('You'\)\}/);
    assert.match(app, /onBack=\{\(\)=>setTab\('Chats'\)\}/);
  });
});
