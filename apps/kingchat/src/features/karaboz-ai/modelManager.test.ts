import { KarabozModelManager } from './modelManager';
import { StaticKarabozModelCatalog } from './modelCatalog';
import type { KarabozModelManifest } from './types';
import type { KarabozModelFileStore } from './runtime/contracts';

const manifest: KarabozModelManifest = {
  id: 'karaboz-test',
  version: '1.0.0',
  fileName: 'karaboz-test.gguf',
  fileSizeBytes: 1024,
  sha256: 'a'.repeat(64),
  licenceUrl: 'https://example.org/licence',
  downloadUrl: 'https://example.org/model.gguf',
  tier: 'lite',
  capabilities: ['chat'],
  supportedPlatforms: ['android', 'ios'],
  minimumAvailableMemoryMB: 512,
  estimatedRuntimeMemoryMB: 256,
  contextLength: 2048,
};

async function run(): Promise<void> {
  let installed = false;
  let deleted = false;
  const fileStore: KarabozModelFileStore = {
    async getLocalPath() { return installed ? '/app/private/karaboz-test.gguf' : null; },
    async verifyFile() { return installed; },
    async downloadWithConsent(_model, onProgress) {
      onProgress?.(512, 1024);
      installed = true;
      return '/app/private/karaboz-test.gguf';
    },
    async deleteModel() { installed = false; deleted = true; },
  };
  const progress: number[] = [];
  const manager = new KarabozModelManager({
    catalog: new StaticKarabozModelCatalog([manifest]),
    fileStore,
    onProgress: (item) => progress.push(item.fraction),
  });

  const before = await manager.list();
  if (before[0]?.installed) throw new Error('A missing model must not appear installed.');
  const path = await manager.install('karaboz-test');
  if (!installed || path !== '/app/private/karaboz-test.gguf') throw new Error('Install did not complete.');
  if (progress[0] !== 0.5) throw new Error('Download progress was not forwarded.');
  await manager.activate('karaboz-test');
  let blocked = false;
  try { await manager.remove('karaboz-test'); } catch { blocked = true; }
  if (!blocked) throw new Error('An active model must not be deleted.');
  manager.deactivate();
  await manager.remove('karaboz-test');
  if (!deleted || installed) throw new Error('Model removal did not complete.');
  console.log('Karaboz model manager tests passed (6 checks).');
}

void run();
