import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');

describe('Guftin press-and-hold voice-message composer', () => {
  it('uses the reference-style rounded message field with emoji, attachment and camera controls', () => {
    assert.match(app, /backgroundColor:'#fff',borderRadius:29/);
    assert.match(app, />☻<\/Text>/);
    assert.match(app, />📎<\/Text>/);
    assert.ok(app.includes('>📷</Text>'));
    assert.match(app, /placeholder=.*'Message'/);
  });

  it('shows the microphone for an empty direct/group chat and a send button when text is entered', () => {
    assert.match(app, /active\.kind!=='channel'&&active\.kind!=='announcement'&&!draft\.trim\(\)/);
    assert.match(app, /voiceMicResponder\.panHandlers/);
    assert.match(app, /disabled=\{!draft\.trim\(\)\|\|sending\}/);
    assert.match(app, /onPress=\{\(\)=>\{void sendMessage\(\);\}\}/);
  });

  it('starts recording on press and sends when the user releases without locking', () => {
    assert.match(app, /onPanResponderGrant:[\s\S]*voiceComposerActionsRef\.current\.start\(\)/);
    assert.match(app, /if\(mode==='recording'\)void voiceComposerActionsRef\.current\.send\(\)/);
    assert.match(app, /startVoiceRecording=async/);
    assert.match(app, /Audio\.RecordingOptionsPresets\.HIGH_QUALITY/);
  });

  it('locks on a right swipe and does not auto-send when the locked gesture is released', () => {
    assert.match(app, /gesture\.dx>92\)setVoiceComposerModeSafe\('locked'\)/);
    assert.match(app, /A right-slide locks the recorder\. Release alone must never send it\./);
    assert.match(app, /voiceComposerMode==='locked'/);
    assert.match(app, /stopVoiceRecording\('save'\)/);
  });

  it('allows a locked recording to be stopped, then sent or discarded', () => {
    assert.match(app, />■ Stop<\/Text>/);
    assert.match(app, /stopVoiceRecording\('send'\)/);
    assert.match(app, /stopVoiceRecording\('discard'\)/);
    assert.match(app, /Voice message ready to send/);
  });

  it('cancels and deletes the local audio file on a downward swipe instead of sending it', () => {
    assert.match(app, /gesture\.dy>82\)setVoiceComposerModeSafe\('cancelling'\)/);
    assert.match(app, /if\(mode==='cancelling'\)void voiceComposerActionsRef\.current\.cancel\(\)/);
    assert.match(app, /if\(mode==='discard'\)/);
    assert.match(app, /if\(file\.exists\)file\.delete\(\)/);
  });

  it('keeps voice messages end-to-end encrypted and sends them as audio attachments', () => {
    assert.match(app, /const uploadVoiceMessage=async\(uri:string\)/);
    assert.match(app, /encryptMediaForDevices\(plain,devices\|\|\[\],deviceIdentity,'audio\/mp4','voice-message\.m4a'\)/);
    assert.match(app, /message_type:'audio',attachment_url:objectPath/);
    assert.match(app, /supabase\.storage\.from\('chat-media'\)\.upload/);
  });

  it('restores normal audio playback mode after stop, send, retry or cancel', () => {
    assert.match(app, /allowsRecordingIOS:false,[\s\S]*playsInSilentModeIOS:true,[\s\S]*shouldDuckAndroid:false/);
    assert.match(app, /setVoicePendingUri\(uri\)/);
    assert.match(app, /Your recording is kept here\. Tap Send to try again\./);
  });
});
