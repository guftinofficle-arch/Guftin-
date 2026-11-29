import {
  rankKarabozModels,
  selectKarabozModel,
  validateKarabozModelManifest,
} from './modelSelector';
import type { KarabozDeviceProfile, KarabozModelManifest } from './types';

const profile = (overrides: Partial<KarabozDeviceProfile> = {}): KarabozDeviceProfile => ({
  platform: 'android',
  availableMemoryMB: 6000,
  modelMemoryBudgetMB: 1200,
  totalMemoryMB: 8000,
  architecture: 'arm64-v8a',
  thermalState: 'nominal',
  lowPowerMode: false,
  manufacturer: 'Test',
  modelName: 'Test Device',
  deviceYearClass: 2024,
  isPhysicalDevice: true,
  maxAppMemoryMB: 4096,
  lowMemory: false,
  isLowRamDevice: false,
  acceleratedInferenceAvailable: false,
  ...overrides,
});

const model = (tier: KarabozModelManifest['tier'], overrides: Partial<KarabozModelManifest> = {}): KarabozModelManifest => ({
  id: `model-${tier}`,
  version: '1.0.0',
  fileName: `model-${tier}.gguf`,
  fileSizeBytes: tier === 'lite' ? 100 : tier === 'standard' ? 300 : 600,
  sha256: 'a'.repeat(64),
  licenceUrl: 'https://example.org/licence',
  tier,
  capabilities: ['chat'],
  supportedPlatforms: ['android', 'ios'],
  minimumAvailableMemoryMB: 512,
  estimatedRuntimeMemoryMB: tier === 'lite' ? 512 : tier === 'standard' ? 1500 : 3000,
  contextLength: 4096,
  downloadUrl: 'https://example.org/model.gguf',
  ...overrides,
});

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Karaboz model test failed: ${message}`);
}

const lite = model('lite');
const standard = model('standard');
const advanced = model('advanced');

function run(): void {
  const all = [lite, standard, advanced];

  assert(
    selectKarabozModel({ device: profile(), models: all }).model?.tier === 'advanced',
    'nominal high-memory device should permit Advanced',
  );

  assert(
    selectKarabozModel({ device: profile({ lowPowerMode: true }), models: all }).model?.tier === 'lite',
    'battery saver must cap selection at Lite',
  );

  assert(
    selectKarabozModel({ device: profile({ thermalState: 'unknown' }), models: all }).model?.tier === 'standard',
    'unknown thermal state must not permit Advanced',
  );

  assert(
    selectKarabozModel({ device: profile(), models: all, preferredTier: 'lite' }).model?.tier === 'lite',
    'Lite preference must never silently select a larger tier',
  );

  assert(
    selectKarabozModel({ device: profile({ thermalState: 'critical' }), models: all }).model === null,
    'critical thermal state must block model loading',
  );

  assert(
    selectKarabozModel({ device: profile({ availableMemoryMB: 2500 }), models: all }).model?.tier === 'lite',
    'live memory reserve must be maintained before model selection',
  );

  assert(
    rankKarabozModels({ device: profile(), models: [model('lite', { downloadUrl: 'http://unsafe.test/model.gguf' })] }).models.length === 0,
    'non-HTTPS model download URLs must be rejected',
  );

  assert(
    validateKarabozModelManifest(model('lite')),
    'well-formed approved manifest should pass validation',
  );

  assert(
    !validateKarabozModelManifest(model('lite', { sha256: 'not-a-checksum' })),
    'invalid checksum must be rejected',
  );

  assert(
    !validateKarabozModelManifest(model('lite', { contextLength: 16384 })),
    'context above the runtime-supported limit must be rejected',
  );

  console.log('Karaboz adaptive model tests passed (10 checks).');
}

run();
