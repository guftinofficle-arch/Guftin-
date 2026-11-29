# Karaboz AI — Privacy, Offline, Performance and Production QA

**Branch:** `feature/karaboz-ai-adaptive-ondevice`  
**App:** Guftin 1.6.2 — Android `com.guftin.app` / iOS `com.guftin.app`

## Automated checks

- TypeScript validation and adaptive model, multilingual, calculator/tool and model-manager regression suites.
- Static privacy-boundary checks across assistant orchestration, local inference, encrypted history/memory, local knowledge, voice and vision. Direct HTTP, websocket, Supabase-client, hosted-AI and telemetry hooks are blocked from these AI feature paths.
- Authenticated NaCl secretbox encryption; keys in platform SecureStore; iOS device-only key accessibility; opt-in memory default; size-limited user-selected local document import; file-only image URI boundary.
- A 5,000-iteration adaptive model-selector performance smoke test. This only tests JavaScript selector cost; it does not measure model token throughput, model-load time, app startup, RAM, GPU/Metal or battery.
- Android and iOS JavaScript bundle exports.
- Signed Android production APK and Play Store AAB plus signed iOS production IPA, with package/version/certificate checks.

## Privacy and offline design boundary

Karaboz text inference is intended to execute through local llama.cpp from a local model file. Prompts, answers, conversation history and optional memory are not meant to be sent to a remote inference service. The model manager is the intentional network boundary for explicit, user-consented model downloads and integrity verification.

Conversation and memory values are encrypted before AsyncStorage persistence. Encryption keys are stored using Expo SecureStore. Local memory defaults to disabled and requires explicit opt-in.

Voice currently offers operating-system text-to-speech; offline availability depends on voice packs on the handset. Speech-to-text is not implemented. Vision currently supports user image selection only; multimodal inference is not implemented because a compatible model/projector and native image runtime are still required.

## Physical-device acceptance still required

Run these tests on the signed build on a supported Android phone and iPhone:

1. Install a model with explicit consent while online; record model ID, version and checksum verification.
2. Enable airplane mode, force-close and relaunch Guftin, then generate a fresh Karaboz answer. Verify it streams and local conversation history persists after restart.
3. Inspect network traffic during generation and confirm no prompt/answer leaves the device. Confirm the only expected model-related network traffic is the explicit model download.
4. Delete a conversation and local memory entry, restart the app, and confirm the deleted content stays deleted.
5. Test low-storage, low-memory, thermal warning, app backgrounding, incoming-call interruption, stop generation, model unload and reload.
6. Re-test Guftin sign-in, 1:1 chat, group chat, voice/video calls, notifications, media, statuses, channels, business features and Magic Moments.
7. Measure cold model load, first-token latency, steady tokens/second, peak process memory and battery impact per approved model tier against device-specific baselines.

## Build credentials and limits

Android requires the `EXPO_TOKEN` GitHub secret. The APK job verifies the previously used Android signing SHA-256 fingerprint; set `GUFTIN_ANDROID_CERT_SHA256` only if the owner has confirmed a different expected certificate. iOS requires `EXPO_TOKEN`, working Apple/EAS signing credentials, and a real `ADMOB_IOS_APP_ID` variable or secret. The Google sample/test AdMob ID is rejected for production.

A green hosted workflow proves automated checks and hosted builds passed; it cannot prove on-device airplane-mode behavior, radio-level privacy, performance across devices, store approval or real-user call/chat regression. Those require installation and testing on actual devices.
