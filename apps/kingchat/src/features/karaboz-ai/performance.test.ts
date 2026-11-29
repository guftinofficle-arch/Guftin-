import { performance } from 'node:perf_hooks';
import { rankKarabozModels } from './modelSelector';
import type { KarabozDeviceProfile, KarabozModelManifest } from './types';

const device: KarabozDeviceProfile = {
  platform: 'android', availableMemoryMB: 6000, modelMemoryBudgetMB: 1800,
  totalMemoryMB: 8192, architecture: 'arm64-v8a', thermalState: 'nominal',
  lowPowerMode: false, manufacturer: 'CI', modelName: 'Synthetic benchmark device',
  deviceYearClass: 2025, isPhysicalDevice: false, maxAppMemoryMB: 4096,
  lowMemory: false, isLowRamDevice: false, acceleratedInferenceAvailable: false,
};
const models: KarabozModelManifest[] = [
  { id: 'lite', version: '1', fileName: 'lite.gguf', fileSizeBytes: 100, sha256: 'a'.repeat(64), licenceUrl: 'https://example.org/licence', tier: 'lite', capabilities: ['chat'], supportedPlatforms: ['android', 'ios'], minimumAvailableMemoryMB: 256, estimatedRuntimeMemoryMB: 512, contextLength: 2048, downloadUrl: 'https://example.org/lite.gguf' },
  { id: 'standard', version: '1', fileName: 'standard.gguf', fileSizeBytes: 200, sha256: 'b'.repeat(64), licenceUrl: 'https://example.org/licence', tier: 'standard', capabilities: ['chat'], supportedPlatforms: ['android', 'ios'], minimumAvailableMemoryMB: 512, estimatedRuntimeMemoryMB: 1024, contextLength: 4096, downloadUrl: 'https://example.org/standard.gguf' },
  { id: 'advanced', version: '1', fileName: 'advanced.gguf', fileSizeBytes: 400, sha256: 'c'.repeat(64), licenceUrl: 'https://example.org/licence', tier: 'advanced', capabilities: ['chat'], supportedPlatforms: ['android', 'ios'], minimumAvailableMemoryMB: 1024, estimatedRuntimeMemoryMB: 2048, contextLength: 4096, downloadUrl: 'https://example.org/advanced.gguf' },
];
const iterations = 5000;
const started = performance.now();
for (let index = 0; index < iterations; index += 1) {
  const result = rankKarabozModels({ device, models });
  if (result.models[0]?.tier !== 'advanced') throw new Error('Adaptive selection behavior regressed.');
}
const elapsedMs = performance.now() - started;
if (elapsedMs > 5000) throw new Error('Selector exceeded the 5-second / 5,000-iteration smoke budget: ' + elapsedMs.toFixed(1) + ' ms');
console.log('Karaboz selector performance smoke passed: ' + iterations + ' runs in ' + elapsedMs.toFixed(1) + ' ms.');
