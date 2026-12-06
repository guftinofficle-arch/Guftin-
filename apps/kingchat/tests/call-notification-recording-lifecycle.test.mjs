import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const appConfig = readFileSync(path.join(root, 'app.config.js'), 'utf8');
const callKeepPlugin = readFileSync(path.join(root, 'plugins', 'with-callkeep-android.js'), 'utf8');
const ringtoneGenerator = path.join(root, 'scripts', 'prepare-call-ringtone.js');

describe('incoming call notification and recording lifecycle', () => {
  it('uses a standard incoming-call notification with Accept and Decline actions', () => {
    assert.match(app, /const CALL_NOTIFICATION_CHANNEL_ID = 'guftin_call_ringtone_v5'/);
    assert.match(app, /buttonTitle:'Accept'/);
    assert.match(app, /buttonTitle:'Decline'/);
    assert.ok(app.includes('priority: Notifications.AndroidNotificationPriority.MAX'));
    assert.ok(app.includes('sticky: true'));
    assert.match(app, /sound: AppState\.currentState === 'active' \? false : CALL_RINGTONE_SOUND/);
    assert.doesNotMatch(app, /__guftin_full_screen_intent/);
    assert.doesNotMatch(app, /RNCallKeep\.displayIncomingCall|RNCallKeep\.setup|ensureCallKeepReady|Enable Guftin call screen/);
    assert.doesNotMatch(appConfig, /android\.permission\.USE_FULL_SCREEN_INTENT/);
    assert.doesNotMatch(callKeepPlugin, /android\.permission\.USE_FULL_SCREEN_INTENT|showWhenLocked|turnScreenOn/);
  });

  it('loops the original Guftin ringtone while the app is foregrounded and stops it with call state', () => {
    assert.match(app, /Audio\.Sound\.createAsync\([\s\S]*isLooping: true, volume: 1\.0/);
    assert.match(app, /if\(incomingCall\?\.id&&nextState==='active'\)\s*\{\s*void startIncomingCallRingtone\(\);/);
    assert.match(app, /else\s*\{\s*void stopIncomingCallRingtone\(\);/);
    assert.match(app, /if\(incomingCall\?\.id&&nextState!=='active'\)void presentNativeIncomingCall\(\{/);
    execFileSync(process.execPath, [ringtoneGenerator], { cwd: root });
    const wav = readFileSync(path.join(root, 'assets', 'guftin_call_ringtone.wav'));
    assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
    assert.equal(wav.readUInt32LE(24), 44100);
    assert.ok(wav.length > 1_500_000, 'ringtone should be a sustained multi-second sound');
  });

  it('asks for notification permission once during onboarding and defers mic/camera prompts to feature use', () => {
    assert.match(app, /const PERMISSION_SETUP_STEPS = \[[\s\S]*key:'notifications'[\s\S]*\] as const/);
    assert.match(app, /permission=await Notifications\.requestPermissionsAsync\(\)/);
    assert.match(app, /const permission=await Audio\.requestPermissionsAsync\(\)/);
    assert.match(app, /requestCameraPermissionsAsync/);
    assert.doesNotMatch(app, /IntentLauncher|fullScreenCalls|__guftin_full_screen_intent/);
  });

  it('uses the full ringtone audio focus while foregrounded and avoids a full-screen permissions walkthrough', () => {
    assert.ok(app.includes('interruptionModeAndroid: InterruptionModeAndroid.DoNotMix'));
    assert.match(app, /shouldDuckAndroid: false/);
    assert.match(app, /volume: 1\.0/);
    assert.match(app, /setSettingsOpen\(false\);void requestPermissionSetupStep\(\)/);
    assert.match(app, /const PERMISSION_SETUP_STEPS = \[[\s\S]*key:'notifications'/);
    assert.match(app, /const permission=await Audio\.requestPermissionsAsync\(\)/);
    assert.match(app, /requestCameraPermissionsAsync/);
  });

  it('keeps Android incoming calls in a compact notification instead of a full-screen call page', () => {
    assert.match(app, /if\(incomingCall&&Platform\.OS!=='android'\)/);
    assert.doesNotMatch(app, /if\(incomingCall\)\{\s*return <CallLobbyScreen/);
    assert.match(app, /__guftin_local_incoming_call: true/);
    assert.match(app, /if\(data\?\.__guftin_local_incoming_call\)return/);
    assert.match(app, /await presentNativeIncomingCall\(\{/);
    assert.match(app, /Alert\.alert\([\s\S]*'Decline'[\s\S]*'Accept'/);
  });

  it('finalizes recordings asynchronously and prevents recording/network waits from blocking hangup', () => {
    assert.match(app, /for\(let attempt=0;attempt<120;attempt\+\+\)/);
    assert.match(app, /void finalize\(\)/);
    assert.match(app, /void recordingController\.stopAndSave\(\)/);
    assert.match(app, /roomController\.disconnect\(\),new Promise<void>\(resolve=>setTimeout\(resolve,1100\)\)/);
    assert.match(app, /if\(latest\.status==='complete'\)\{await saveRecordingToPhone\(latest\);break;\}/);
  });
});
