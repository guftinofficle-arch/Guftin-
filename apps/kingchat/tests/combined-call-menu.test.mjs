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

  it('uses a larger two-line title in the chat header', () => {
    assert.match(app, /numberOfLines=\{2\} ellipsizeMode="tail" style=\{\{fontWeight:'900',fontSize:18,lineHeight:21/);
  });
});
