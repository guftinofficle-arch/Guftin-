# Karaboz Production QA Implementation Plan

> **Execution:** Implemented inline on the existing isolated Karaboz feature branch.

**Goal:** Add repeatable privacy/offline boundary tests, adaptive-selection performance regression coverage, and current-branch Android/iOS production build gates.

**Architecture:** Isolate pure calculator logic from React Native imports so Node tests run without native-module bundling. Add static privacy-boundary checks and selector timing, then gate platform-specific signed builds behind the common quality checks.

**Tech Stack:** Expo SDK 54, React Native 0.81.5, TypeScript, Node 22, tsx, GitHub Actions, EAS local builds, Android SDK/NDK and Xcode.

**Spec:** `apps/kingchat/KARABOZ_AI_IMPLEMENTATION_PLAN.md`

## Global Constraints

- No prompt, response, history or memory remote inference/telemetry.
- Local model path only for llama.cpp inference; model downloads require explicit consent.
- Local history and memory remain encrypted at rest; memory defaults off.
- No new runtime dependency for these tests.
- Android package and iOS bundle ID remain `com.guftin.app`.

## Review Focus

- Node tests accidentally import React Native native modules.
- AI inference code gains a network or telemetry dependency.
- Local memory becomes enabled without user opt-in.
- Expo config and signed package metadata diverge.
- Hosted CI passes while physical-device offline, thermal, memory or radio behavior remains untested.

## Tasks

### Task 1: Isolate calculator tests
- Extract the pure arithmetic parser to `src/features/karaboz-ai/calculator.ts`.
- Keep the tool registry importing that pure module.
- Point calculator tests directly at the pure module.

### Task 2: Privacy/offline and performance regressions
- Add a Node source-boundary test for local inference, encryption, opt-in memory, file-only vision and absence of direct network/telemetry APIs.
- Add a 5,000-iteration model-selector performance smoke test.
- Add npm scripts and run both in Karaboz CI.

### Task 3: Production QA workflow
- Add current-branch quality gates, Android signed APK/AAB jobs and an iOS signed IPA job.
- Validate effective Expo identifiers and reject the iOS test AdMob ID.
- Document required physical-device acceptance tests and limits of hosted CI.
