import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments premium visual system', () => {
  it('uses the midnight purple, violet and warm gold visual palette', () => {
    assert.match(screen, /bg:'#090722'/);
    assert.match(screen, /gold:'#ffd16a'/);
    assert.match(screen, /purple:'#8d43ff'/);
  });

  it('renders distinct dimensional artwork for each moment type', () => {
    assert.match(screen, /const MagicMomentArtwork=/);
    for (const kind of ['birthday', 'capsule', 'future_message', 'secret_surprise', 'together', 'anniversary']) {
      assert.ok(screen.includes(kind + ":{emoji:"), 'Missing dimensional artwork: ' + kind);
    }
  });

  it('adds lightweight looping 3D-inspired depth motion', () => {
    assert.match(screen, /Animated\.loop\(Animated\.sequence/);
    assert.match(screen, /perspective:850/);
    assert.match(screen, /rotateY/);
    assert.match(screen, /heroFloat/);
  });

  it('uses the feature artwork on create, detail, birthday and capsule screens', () => {
    assert.match(screen, /MagicMomentArtwork kind=\{kind\}/);
    assert.match(screen, /MagicMomentArtwork kind=\{selected\.kind\}/);
    assert.match(screen, /MagicMomentArtwork kind="birthday"/);
    assert.match(screen, /MagicMomentArtwork kind="capsule"/);
    assert.match(screen, /MagicMomentArtwork kind="future_message"/);
  });
});
