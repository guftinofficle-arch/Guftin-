import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const runtime = readFileSync(path.join(root, 'src', 'features', 'karaboz', 'karabozRuntime.ts'), 'utf8');

describe('Karaboz chat layout and conversation', () => {
  it('keeps the composer keyboard-aware and above the keyboard', () => {
    assert.match(app, /tab==='AI'\?<KeyboardAvoidingView/);
    assert.match(app, /keyboardDidShow/);
    assert.match(app, /keyboardDidHide/);
    assert.match(app, /setAiKeyboardVisible\(true\)/);
    assert.match(app, /tab==='AI'&&aiKeyboardVisible/);
  });

  it('keeps the send control visible beside a flexible multiline input', () => {
    assert.match(app, /accessibilityLabel="Send message to Karaboz"/);
    assert.match(app, /width:46,height:46,flexShrink:0/);
    assert.match(app, /flex:1,minWidth:0,minHeight:44,maxHeight:116/);
    assert.match(app, /textAlignVertical="center"/);
  });

  it('keeps message history scrolling to the newest conversation item', () => {
    assert.match(app, /ref=\{aiMessagesScrollRef\}/);
    assert.match(app, /scrollToEnd\(\{animated:true\}\)/);
    assert.match(app, /loadKarabozHistory\(session\.user\.id\)/);
    assert.match(app, /saveKarabozHistory\(session\.user\.id,next\)/);
  });

  it('preserves voice input, voice output and all existing AI modes', () => {
    for (const token of ['startKarabozVoiceInput', 'speakKarabozReply', 'aiVoiceEnabled', "['chat','Ask AI']", "['write','Write']", "['translate','Translate']", "['summarize','Summarize']", "['reply','Suggest reply']"]) {
      assert.ok(app.includes(token), 'missing Karaboz capability: ' + token);
    }
  });

  it('keeps default chat replies concise without changing the local model runtime', () => {
    assert.match(runtime, /Keep the usual answer to 1–3 short sentences/);
    assert.match(runtime, /n_predict:256/);
    assert.match(runtime, /initLlama/);
    assert.match(runtime, /chooseTier/);
  });
});


  it('hides bottom navigation and the ad slot while the user is typing', () => {
    assert.match(app, /adsReady&&tab!=='You'&&tab!=='Magic'&&!\(tab==='AI'&&aiKeyboardVisible\)/);
    assert.match(app, /tab!=='Magic'&&!\(tab==='AI'&&aiKeyboardVisible\)/);
  });
