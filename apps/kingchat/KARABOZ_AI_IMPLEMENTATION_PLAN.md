# Karaboz AI — Adaptive On-Device Implementation Plan

**Target app:** Guftin (Expo SDK 54 / React Native 0.81.5)  
**Base branch:** `feature/guftin-20-feature-upgrade`  
**Implementation branch:** `feature/karaboz-ai-adaptive-ondevice`  
**Decision:** Adaptive, on-device inference only. No external AI API and no cloud inference fallback.

## 1. Product goal

Integrate Karaboz AI into the existing Guftin mobile app so that the language model runs on the user's Android or iOS device. After a model is downloaded and installed, ordinary text conversations must work without an internet connection. User prompts, generated answers, conversation history, and optional memory must remain on-device unless the user explicitly exports or shares them.

Network access may be used for an explicit model download, model metadata/version checks, and app updates. These operations must never send chat prompts to a remote inference service.

## 2. Repository audit findings

- The mobile application is in `apps/kingchat`.
- App package: `guftin-mobile`, version `1.6.2`.
- Expo SDK: `~54.0.0`.
- React Native: `0.81.5`.
- New Architecture is enabled in the Expo config.
- Android application ID and iOS bundle ID are both `com.guftin.app`.
- The app uses a single large `App.tsx` entry point and existing feature modules under `apps/kingchat/src/features`.
- Existing local storage includes AsyncStorage and Expo SecureStore. A dedicated encrypted local conversation store still needs to be designed and verified.
- No Karaboz AI implementation was found in the audited source.
- The repository's root README describes an older web starter; the actual Expo mobile app and its build configuration are under `apps/kingchat`.

## 3. Proposed runtime and integration

### Inference engine
- Evaluate `llama.rn` (React Native binding for llama.cpp) as the first runtime.
- Use GGUF model files and native inference on Android and iOS.
- Confirm exact package/runtime compatibility with Expo SDK 54, React Native 0.81.5, New Architecture, Android NDK, and the iOS deployment target before pinning production versions.
- Keep the inference runtime behind a small TypeScript interface so it can be replaced without rewriting the chat UI.
- Do not run inference through Supabase, an external AI provider, or a hosted model endpoint.

### Proposed feature structure
- `src/features/karaboz-ai/types.ts` — shared types and model capabilities.
- `src/features/karaboz-ai/deviceProfile.ts` — device capability and memory-pressure profile.
- `src/features/karaboz-ai/modelCatalog.ts` — approved model metadata, checksums, licences, and capability labels.
- `src/features/karaboz-ai/modelManager.ts` — download, resume, verify, install, remove, and select models.
- `src/features/karaboz-ai/runtime/` — inference adapter and platform-specific runtime boundary.
- `src/features/karaboz-ai/conversationStore.ts` — local conversation persistence.
- `src/features/karaboz-ai/memoryStore.ts` — opt-in, user-editable local memory.
- `src/features/karaboz-ai/KarabozScreen.tsx` — chat UI.
- `src/features/karaboz-ai/components/` — message bubbles, model status, download progress, and settings.
- `src/features/karaboz-ai/__tests__/` — selector, storage, and runtime tests.

This is a proposed structure; it must be reconciled with the app's actual navigation and feature conventions before implementation.

## 4. Adaptive model selection

The selector must not rely on total RAM alone. It should consider:
- OS and device architecture.
- Available memory at runtime and memory pressure.
- Model file size and estimated runtime memory requirement.
- CPU/GPU/NPU capabilities supported by the installed runtime.
- Thermal state and battery-saving state where available.
- Model context length and requested capability.
- Recent inference failures and measured response speed.

Initial model tiers:
1. **Lite:** smallest approved quantized text model for lower-memory devices.
2. **Standard:** balanced quantized text model for mid-range devices.
3. **Advanced:** larger quantized text model only when memory and performance checks pass.

Do not hard-code universal RAM cutoffs before measuring real devices. Maintain a conservative safety margin for Guftin itself, avoid loading multiple models simultaneously, unload models when the AI screen is idle or the OS reports memory pressure, and allow the user to choose a smaller model manually.

If no model can run safely, show a clear compatibility message. Never silently switch to a cloud AI service.

## 5. Model catalogue and download manager

- Start with a small, text-only instruction model for the first working prototype.
- Review each candidate's licence, redistribution terms, supported languages, model card, tokenizer/template, quantization, and known limitations.
- Maintain a signed or otherwise trusted catalogue with model ID, exact file name, version, byte size, checksum, licence URL, supported runtime, tier, and capabilities.
- Download only after clear user consent and show the file size and storage requirement.
- Support pause/resume where reliable, retry, checksum verification, insufficient-storage handling, cancellation, deletion, and model updates.
- Store model files in app-private storage, not public shared folders by default.
- Do not bundle a large model inside the initial APK/IPA; offer an in-app download to avoid oversized app packages.
- Do not execute or install arbitrary model files from untrusted sources.

## 6. First release scope (text assistant)

- Add a Karaboz entry point in Guftin without changing existing chat, calls, channels, Magic Moments, or authentication flows.
- Add first-run explanation: model runs on this device; initial model download needs internet; chat inference works offline.
- Add model setup screen with Lite / Standard / Advanced recommendations.
- Add model download and verification progress.
- Load one model at a time and show loading/ready/error states.
- Support streaming text generation, stop generation, regenerate, copy, and delete conversation.
- Support Urdu and English prompts and test code-switching; do not claim language quality until benchmarked.
- Save chats locally and restore them after app restart.
- Provide clear controls to delete all Karaboz conversations and local memory.
- Add offline indicator and make it clear when a model is not installed.

## 7. Local privacy and data boundaries

- Never send prompts, responses, chat history, or local memory to Supabase or any remote AI inference endpoint.
- Do not include AI conversation text in analytics, crash logs, push notifications, or diagnostic uploads.
- Keep model files and conversation data in app-private storage.
- Protect encryption keys with platform secure storage; evaluate a supported encrypted SQLite implementation compatible with Expo SDK 54 before selecting the database.
- Encrypt local conversation data at rest where technically supported and document what remains visible to a device owner or OS backup.
- Make memory opt-in, inspectable, editable, and deletable.
- Do not use user conversations for model training by default.
- Make export/share a user-initiated action with a clear preview.

## 8. Later capability phases

### Phase 2 — local knowledge and productivity
- Conversation search.
- User-approved notes and local document retrieval (RAG).
- Summaries, translation, rewriting, and message drafting.
- Guftin-aware help content using only approved local documentation.
- Carefully permissioned local tool actions; never allow arbitrary code execution.

### Phase 3 — voice
- On-device speech-to-text.
- Push-to-talk and optional hands-free mode with explicit microphone permission.
- On-device text-to-speech.
- Audio model download and storage management separate from the text model.
- Clear indication when a speech feature requires a separate local model.

### Phase 4 — vision
- On-device image understanding with a compatible multimodal model and projector.
- User chooses each image before analysis.
- Image processing stays local; temporary files are removed after use.
- Vision is enabled only on devices that pass memory and performance checks.

### Phase 5 — advanced assistant
- Structured output and constrained JSON.
- Safe, allowlisted Guftin actions such as drafting a message or summarizing a selected chat.
- Local embeddings and retrieval.
- Optional local model fine-tuning/adapters only after licensing, storage, and performance review.

## 9. Safety, reliability, and UX requirements

- Keep AI work off the main UI thread.
- Add cancellation and timeouts for stuck inference.
- Handle app backgrounding, phone calls, low memory, low storage, thermal throttling, and app termination.
- Avoid blocking Guftin messaging, notifications, or calls while a model is loading or generating.
- Do not claim the model is always correct; show that generated information may need verification.
- Add age-appropriate safeguards and prevent the assistant from providing dangerous instructions.
- Do not collect sensitive data unnecessarily.
- Respect battery saver and provide a user-visible option to stop generation.

## 10. Verification and acceptance criteria

### Runtime
- Model loads from app-private storage on a physical Android device.
- Model loads from app-private storage on a supported physical iPhone.
- A prompt produces streamed tokens with no network connection.
- Network inspection confirms no prompt/response is sent to a remote endpoint.
- Model unload releases memory and the app recovers from memory pressure.

### Adaptive selection
- Selector chooses only models that pass the current device profile.
- Low-memory simulation selects Lite or blocks safely.
- High-memory devices may select Advanced only after a successful capability check.
- Failed model load falls back to a smaller local model only; never to cloud inference.

### App regression
- Sign-in, direct chat, group chat, calls, notifications, media, statuses, channels, business, and Magic Moments remain functional.
- Android hardware back navigation remains correct.
- No new startup hang or crash.
- TypeScript checks and Android/iOS native builds pass.

### Privacy
- No AI prompt or response appears in network traffic, remote logs, or analytics.
- Conversation deletion and memory deletion are verified.
- Model download uses checksum verification and clear consent.

## 11. Delivery sequence

1. Complete source/config audit and pin runtime compatibility.
2. Add the isolated Karaboz feature scaffold and native config.
3. Build a minimal local text-generation proof of concept.
4. Add model manager and adaptive selector.
5. Add chat UI and local conversation storage.
6. Run physical-device offline tests and regression tests.
7. Add voice and vision only after text inference is stable.
8. Produce Android APK/AAB and iOS builds from the Karaboz feature branch.
9. Review build logs and test reports before calling the integration production-ready.

## 12. Current status

The isolated Karaboz branch now includes the pinned llama.rn 0.12.0 dependency, repaired Expo plugin configuration, EAS native-artifact preparation, and a concrete llama.cpp adapter for local GGUF inference. The adapter validates local file paths, loads one model, streams tokens, supports stop/unload, and retries iOS Metal load on CPU if Metal initialization fails. Android uses the portable CPU backend in this first integration; Android OpenCL/Hexagon acceleration is intentionally disabled. The local runtime is now connected to a model lifecycle service, app-private resumable file storage, native streaming SHA-256 verification, encrypted local history/memory stores, multilingual prompt assembly and an assistant orchestration service. The UI/navigation, a reviewed catalogue of real model assets, and physical-device/native build verification remain outstanding. Device profiling now combines Expo device/battery APIs with a local native module for live memory, thermal state, low-memory status and iOS Metal capability; native compilation and real-device validation remain outstanding.

- [x] Repository access verified.
- [x] Target mobile app located at `apps/kingchat`.
- [x] Expo / React Native versions and New Architecture checked.
- [x] Dedicated implementation branch created.
- [x] Implementation plan documented.
- [x] Initial Karaboz feature folder, shared model/device types, adaptive selector logic, and local-runtime service contracts added.
- [x] Dedicated TypeScript-check workflow added for the isolated Karaboz branch.
- [x] Added the pinned llama.rn 0.12.0 native dependency and Expo config plugin (New Architecture required; app already has it enabled).
- [x] Added the Expo C++20 / iOS build configuration and EAS native-artifact preparation step.
- [x] Implemented a local llama.cpp runtime adapter with model load, streamed chat completion, stop, unload, local-path-only validation, and iOS Metal-to-CPU fallback.
- [ ] Runtime version and native build compatibility verified by successful CI and Android/iOS native builds.
- [ ] Karaboz branch TypeScript + adaptive selector test workflow observed and passed.
- [x] Runtime dependency added.
- [x] Local text inference adapter implemented (requires a locally installed GGUF model to execute).
- [x] Expo SDK 54 device/battery probing added: platform, model, manufacturer, year class, total RAM, CPU architecture, physical-device status, low-power mode and Android VM heap ceiling (diagnostic only).
- [x] Local native Expo module added for live available memory, low-memory pressure, thermal state and accelerator capability (Android Kotlin + iOS Swift).
- [x] Adaptive selector connected to live native memory/thermal/power profile, with a conservative total-RAM fallback if native telemetry is unavailable.
- [x] Adaptive model ranking now validates model manifests (HTTPS sources, SHA-256, file size, capabilities, platform, and runtime-supported context length).
- [x] User-selected tier is enforced as a maximum; thermal/power/low-memory caps prevent unsafe tier escalation.
- [x] Adaptive preparation tries approved, already-installed local models in ranked order, verifies files, loads one model at a time, and falls back to a smaller local model after load failure.
- [x] Added automated adaptive selector tests and CI test execution.
- [ ] Native module autolinking, Kotlin/Swift compilation and physical-device telemetry accuracy verified by Android/iOS builds and handset tests.
- [ ] Model manager implemented (download/resume/consent/storage lifecycle remains a separate next task).
- [ ] Karaboz UI and local conversation store implemented.
- [ ] Android and iOS physical-device offline tests passed.

**Important:** The manager and local data services are implemented as reusable modules, but they are not yet wired to visible Guftin screens and there is not yet a reviewed downloadable model catalogue. Do not describe Karaboz as user-testable or production-ready until model assets, UI integration, CI, native builds and physical-device offline tests pass.
\n\n## 13. Model manager, local memory and multilingual services (2026-11-29)\n\n- `modelManager.ts` coordinates approved model listing, install with explicit consent, progress reporting, integrity verification, activation resolution and removal.\n- `expoModelFileStore.ts` stores GGUF files in app-private document storage, checks free storage, persists resumable download state and delegates streaming SHA-256 to the native module.\n- `KarabozDeviceModule` now exposes app-private streaming SHA-256 verification on Android (MessageDigest) and iOS (CryptoKit).\n- `conversationStore.ts` and `memoryStore.ts` encrypt JSON using NaCl secretbox; the encryption key is stored in SecureStore. Memory is off by default and manually edited by the user.\n- `assistantService.ts` assembles recent conversation history and opt-in memory into a local prompt, streams tokens from the local runtime, and stores the resulting answer locally.\n- `languageIntelligence.ts` provides script hints and same-language/code-switch prompt instructions. This is prompt-level multilingual handling, not a guarantee that every model is fluent in every language.\n- A real, reviewed catalogue with specific model IDs, licences, file URLs and checksums is still required before a model can be installed. The catalogue class currently validates manifests supplied by the app; it does not invent or silently trust a remote catalogue.\n

## 14. Local knowledge, tools, voice and vision foundations (2026-11-29)

- [x] Added encrypted local TXT/Markdown knowledge import (2 MB file limit, 120k text cap), local search, list and delete. No cloud upload or OCR is performed.
- [x] Assistant prompt now receives relevant excerpts from the user's local knowledge base.
- [x] Added allowlisted local tools: arithmetic calculator, local knowledge search and local conversation search. Calculator uses a restricted parser; no eval, shell, arbitrary JavaScript or network actions.
- [x] Added OS text-to-speech service via Expo Speech with stop support. Offline availability depends on installed operating-system voice packs and must be tested per device/language.
- [x] Added image-picker flow and a strict local-only vision runtime interface. It refuses analysis until a compatible multimodal model, projector and native image backend are present; the current llama.cpp text adapter is not a vision engine.
- [x] Added automated tests for the safe calculator tool and wired them into the Karaboz CI workflow.
- [ ] Speech-to-text native adapter for Android/iOS, on-device-only recognition guarantee, language selection and microphone UI remain to be implemented and device-tested.
- [ ] Actual multimodal vision backend, image projector assets, adaptive vision model catalogue and physical-device image inference remain outstanding.
- [ ] Knowledge import currently supports TXT/Markdown only; PDF/DOCX extraction, OCR, chunk embeddings and semantic vector retrieval are not implemented.
- [ ] AI tools are exposed as explicit service calls; model-driven tool-call parsing/confirmation UI and Guftin action allowlist UI remain outstanding.
- [ ] Karaboz chat, voice and vision controls are not yet integrated into visible Guftin navigation/screens.

**Release status:** These commits add real local knowledge retrieval, safe utility tools, OS text-to-speech, and a guarded image-selection/vision boundary. They do not make speech recognition or visual image understanding available yet. Do not claim full Voice AI or Vision AI completion until native STT and multimodal local inference are implemented and tested on physical Android/iOS devices.
