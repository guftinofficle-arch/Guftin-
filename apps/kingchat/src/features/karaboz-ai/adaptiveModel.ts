import type {
  KarabozCapability,
  KarabozDeviceProfile,
  KarabozModelManifest,
  KarabozModelTier,
} from './types';
import { rankKarabozModels } from './modelSelector';
import type {
  KarabozDeviceProfileProvider,
  KarabozLocalInferenceRuntime,
  KarabozModelCatalog,
  KarabozModelFileStore,
} from './runtime/contracts';

export interface PrepareKarabozAdaptiveModelInput {
  deviceProvider: KarabozDeviceProfileProvider;
  catalog: KarabozModelCatalog;
  fileStore: KarabozModelFileStore;
  runtime: KarabozLocalInferenceRuntime;
  requiredCapability?: KarabozCapability;
  preferredTier?: KarabozModelTier;
}

export interface PrepareKarabozAdaptiveModelResult {
  model: KarabozModelManifest | null;
  profile: KarabozDeviceProfile;
  reason: string;
}

/**
 * Chooses and prepares one approved, already-downloaded local model.
 *
 * Missing/corrupt models are skipped. If loading a larger model fails, the
 * next smaller compatible local model is attempted. This never downloads a
 * model without consent and never routes inference to a server.
 */
export async function prepareKarabozAdaptiveModel(
  input: PrepareKarabozAdaptiveModelInput,
): Promise<PrepareKarabozAdaptiveModelResult> {
  const profile = await input.deviceProvider.getProfile();
  const approvedModels = await input.catalog.listApprovedModels(
    input.requiredCapability ?? 'chat',
  );
  const ranked = rankKarabozModels({
    device: profile,
    models: approvedModels,
    requiredCapability: input.requiredCapability ?? 'chat',
    preferredTier: input.preferredTier,
  });

  if (ranked.models.length === 0) {
    return { model: null, profile, reason: ranked.reason };
  }

  const skipped: string[] = [];
  for (const model of ranked.models) {
    let localPath: string | null = null;
    try {
      localPath = await input.fileStore.getLocalPath(model.id, model.version);
    } catch {
      skipped.push(`${model.id}: local file lookup failed`);
      continue;
    }

    if (!localPath) {
      skipped.push(`${model.id}: not installed`);
      continue;
    }

    let verified = false;
    try {
      verified = await input.fileStore.verifyFile(model, localPath);
    } catch {
      verified = false;
    }
    if (!verified) {
      skipped.push(`${model.id}: file verification failed`);
      continue;
    }

    // Never try to keep two models resident at once.
    if (input.runtime.isModelLoaded()) {
      await input.runtime.unloadModel();
    }

    try {
      await input.runtime.loadModel({
        localModelPath: localPath,
        contextLength: model.contextLength,
        useAcceleration:
          profile.platform === 'ios' && profile.acceleratedInferenceAvailable,
      });
      return {
        model,
        profile,
        reason: `Loaded the ${model.tier} local model successfully.`,
      };
    } catch {
      skipped.push(`${model.id}: runtime load failed`);
      // A partially initialized native context must be released before trying
      // the next candidate. If release fails, stop rather than risk two models.
      await input.runtime.unloadModel().catch(() => {
        throw new Error('Karaboz could not release a failed model safely. Restart Guftin before trying again.');
      });
    }
  }

  return {
    model: null,
    profile,
    reason: skipped.length
      ? `No compatible installed model could be prepared. ${skipped.join('; ')}.`
      : 'No compatible installed local model is available.',
  };
}
