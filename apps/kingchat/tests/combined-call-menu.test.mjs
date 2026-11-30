import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');

describe('compact chat call menu', () => {
  it('offers video, voice and LIVEVERSE from one call control', () => {
    assert.match(app, /One Call button/);
    assert.match(app, /Choose call type/);
    assert.match(app, /Video call/);
    assert.match(app, /Voice call/);
    assert.match(app, /LIVEVERSE/);
    assert.match(app, /startCall\('video'\)/);
    assert.match(app, /startCall\('voice'\)/);
    assert.match(app, /setLiveverseOpen\(true\)/);
  });

  it('persists the combined-call-button preference and keeps legacy controls available when disabled', () => {
    assert.match(app, /saved\.combinedCallButtonEnabled/);
    assert.match(app, /combinedCallButtonEnabled,themeName/);
    assert.match(app, /combinedCallButtonEnabled\?\s*<Btn/);
  });

  it('uses a compact single-line chat title and smaller header controls', () => {
    assert.match(app, /numberOfLines=\{1\} ellipsizeMode="tail" style=\{\{fontWeight:'600',fontSize:16,lineHeight:20/);
    assert.match(app, /minHeight:82,backgroundColor:'#079b5b'/);
    assert.doesNotMatch(app, /TOOLS<\\/Text>/);
    assert.match(app, /label:'Chat tools',icon:'▦',run:\(\)=>setChatToolsOpen\(true\)/);
  });

  it('moves the composer with keyboard events and lets Back dismiss the keyboard first', () => {
    assert.match(app, /Keyboard\.addListener\('keyboardDidShow'/);
    assert.match(app, /Keyboard\.addListener\('keyboardDidHide'/);
    assert.match(app, /if\(active&&chatKeyboardVisible\)\{Keyboard\.dismiss\(\);return true;\}/);
    assert.match(app, /softwareKeyboardLayoutMode/);
  });
});
