import type { KarabozCapability, KarabozModelManifest } from './types';
import { validateKarabozModelManifest } from './modelSelector';
import type { KarabozModelCatalog, KarabozModelFileStore } from './runtime/contracts';

export interface KarabozModelProgress {
  modelId: string;
  receivedBytes: number;
  totalBytes: number;
  fraction: number;
}

export interface KarabozManagedModel {
  manifest: KarabozModelManifest;
  installed: boolean;
  verified: boolean;
  localPath: string | null;
}

export interface KarabozModelManagerOptions {
  catalog: KarabozModelCatalog;
  fileStore: KarabozModelFileStore;
  onProgress?: (progress: KarabozModelProgress) => void;
}

/**
 * Owns the approved model lifecycle. The file-store adapter is responsible
 * for app-private storage, resumable transfer persistence, storage checks and
 * an actual SHA-256 file verifier. A model is never activated before verifyFile
 * succeeds. No inference/network API is accepted by this manager.
 */
export class KarabozModelManager {
  private busy = false;
  private activeModelKey: string | null = null;

  constructor(private readonly options: KarabozModelManagerOptions) {}

  async list(capability: KarabozCapability = 'chat'): Promise<KarabozManagedModel[]> {
    const manifests = await this.options.catalog.listApprovedModels(capability);
    const rows: KarabozManagedModel[] = [];
    for (const manifest of manifests) {
      if (!validateKarabozModelManifest(manifest)) continue;
      let localPath: string | null = null;
      try {
        localPath = await this.options.fileStore.getLocalPath(manifest.id, manifest.version);
      } catch {
        localPath = null;
      }
      let verified = false;
      if (localPath) {
        try {
          verified = await this.options.fileStore.verifyFile(manifest, localPath);
        } catch {
          verified = false;
        }
      }
      rows.push({ manifest, installed: Boolean(localPath && verified), verified, localPath });
    }
    return rows;
  }

  async install(modelId: string, capability: KarabozCapability = 'chat'): Promise<string> {
    return this.withLock(async () => {
      const model = await this.findApproved(modelId, capability);
      // Existing good installs do not need another download.
      const current = await this.options.fileStore.getLocalPath(model.id, model.version);
      if (current && await this.options.fileStore.verifyFile(model, current)) return current;

      let localPath: string | null = null;
      try {
        // The adapter MUST show a clear consent prompt with download size and
        // persist resumable download state. It may reject if consent is denied.
        localPath = await this.options.fileStore.downloadWithConsent(model, (receivedBytes, totalBytes) => {
          this.options.onProgress?.({
            modelId: model.id,
            receivedBytes,
            totalBytes,
            fraction: totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : 0,
          });
        });
        if (!localPath) throw new Error('The model download did not return a local file.');
        const verified = await this.options.fileStore.verifyFile(model, localPath);
        if (!verified) {
          await this.options.fileStore.deleteModel(model.id, model.version).catch(() => undefined);
          throw new Error('Model integrity check failed. The downloaded file was deleted.');
        }
        return localPath;
      } catch (error) {
        if (localPath) {
          await this.options.fileStore.deleteModel(model.id, model.version).catch(() => undefined);
        }
        throw error;
      }
    });
  }

  async activate(
    modelId: string,
    capability: KarabozCapability = 'chat',
  ): Promise<{ manifest: KarabozModelManifest; localPath: string }> {
    const manifest = await this.findApproved(modelId, capability);
    const localPath = await this.options.fileStore.getLocalPath(manifest.id, manifest.version);
    if (!localPath || !(await this.options.fileStore.verifyFile(manifest, localPath))) {
      throw new Error('This model is not installed or did not pass its integrity check.');
    }
    this.activeModelKey = `${manifest.id}@${manifest.version}`;
    return { manifest, localPath };
  }

  async remove(modelId: string, version?: string): Promise<void> {
    return this.withLock(async () => {
      const capabilities: KarabozCapability[] = ['chat', 'vision', 'speech-to-text', 'text-to-speech', 'embeddings'];
      const catalogues = await Promise.all(capabilities.map((capability) => this.options.catalog.listApprovedModels(capability)));
      const candidates = catalogues.flat();
      const matches = candidates.filter((item, index) =>
        item.id === modelId &&
        (!version || item.version === version) &&
        candidates.findIndex((candidate) => candidate.id === item.id && candidate.version === item.version) === index,
      );
      if (!matches.length) throw new Error('Only models in the approved catalogue can be removed.');
      for (const model of matches) {
        const key = `${model.id}@${model.version}`;
        if (this.activeModelKey === key) {
          throw new Error('Deactivate this model before deleting it.');
        }
        await this.options.fileStore.deleteModel(model.id, model.version);
      }
    });
  }

  deactivate(): void {
    this.activeModelKey = null;
  }

  getActiveModelKey(): string | null {
    return this.activeModelKey;
  }

  private async findApproved(id: string, capability: KarabozCapability): Promise<KarabozModelManifest> {
    const models = await this.options.catalog.listApprovedModels(capability);
    const model = models.find((item) => item.id === id);
    if (!model || !validateKarabozModelManifest(model)) {
      throw new Error('The requested model is not in the validated approved catalogue.');
    }
    return model;
  }

  private async withLock<T>(operation: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Another model-management operation is already running.');
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }
}
