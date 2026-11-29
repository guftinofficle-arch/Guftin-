import type { KarabozCapability, KarabozModelManifest } from './types';
import type { KarabozModelCatalog } from './runtime/contracts';
import { validateKarabozModelManifest } from './modelSelector';

/**
 * Validates a trusted, app-provided catalogue before exposing it to the
 * manager. Do not populate this from arbitrary URLs or unsigned user input.
 * A production catalogue should be reviewed, versioned and signature-verified
 * by the app before constructing this class.
 */
export class StaticKarabozModelCatalog implements KarabozModelCatalog {
  private readonly models: KarabozModelManifest[];

  constructor(models: readonly KarabozModelManifest[]) {
    const ids = new Set<string>();
    for (const model of models) {
      if (!validateKarabozModelManifest(model)) {
        throw new Error(`Rejected invalid Karaboz model manifest: ${model?.id ?? 'unknown'}`);
      }
      const key = `${model.id}@${model.version}`;
      if (ids.has(key)) throw new Error(`Duplicate Karaboz model entry: ${key}`);
      ids.add(key);
    }
    this.models = models.map((model) => ({
      ...model,
      capabilities: [...model.capabilities],
      supportedPlatforms: [...model.supportedPlatforms],
    }));
  }

  async listApprovedModels(capability: KarabozCapability): Promise<KarabozModelManifest[]> {
    return this.models
      .filter((model) => model.capabilities.includes(capability))
      .map((model) => ({
        ...model,
        capabilities: [...model.capabilities],
        supportedPlatforms: [...model.supportedPlatforms],
      }));
  }
}
