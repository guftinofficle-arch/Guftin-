import type {
  KarabozCapability,
  KarabozDeviceProfile,
  KarabozModelManifest,
  KarabozModelSelection,
  KarabozModelTier,
} from './types';

/** Reserve headroom for Guftin, React Native, OS and transient allocations. */
export const KARABOZ_APP_MEMORY_RESERVE_MB = 1024;

const TIER_RANK: Record<KarabozModelTier, number> = {
  lite: 1,
  standard: 2,
  advanced: 3,
};

export interface SelectKarabozModelOptions {
  device: KarabozDeviceProfile;
  models: KarabozModelManifest[];
  requiredCapability?: KarabozCapability;
  preferredTier?: KarabozModelTier;
  memoryReserveMB?: number;
}

export interface RankKarabozModelsResult {
  models: KarabozModelManifest[];
  reason: string;
}

/** Reject malformed or untrusted catalogue entries before they reach a downloader/runtime. */
export function validateKarabozModelManifest(model: KarabozModelManifest): boolean {
  if (!model || typeof model !== 'object') return false;
  if (typeof model.id !== 'string' || !model.id.trim()) return false;
  if (typeof model.version !== 'string' || !model.version.trim()) return false;
  if (typeof model.fileName !== 'string' || !model.fileName.trim()) return false;
  if (/[\\\\/]/.test(model.fileName) || model.fileName === '.' || model.fileName === '..') return false;
  if (typeof model.sha256 !== 'string') return false;
  if (typeof model.licenceUrl !== 'string' || typeof model.downloadUrl !== 'string') return false;
  if (!Number.isSafeInteger(model.fileSizeBytes) || model.fileSizeBytes <= 0) return false;
  if (!/^[a-f0-9]{64}$/i.test(model.sha256)) return false;
  if (!isHttpsUrl(model.licenceUrl) || !isHttpsUrl(model.downloadUrl)) return false;
  if (!['lite', 'standard', 'advanced'].includes(model.tier)) return false;
  const allowedCapabilities: KarabozCapability[] = ['chat', 'vision', 'speech-to-text', 'text-to-speech', 'embeddings'];
  if (!Array.isArray(model.capabilities) || model.capabilities.length === 0) return false;
  if (!model.capabilities.every((capability) => allowedCapabilities.includes(capability))) return false;
  if (!Array.isArray(model.supportedPlatforms) || model.supportedPlatforms.length === 0) return false;
  if (!model.supportedPlatforms.every((p) => p === 'android' || p === 'ios')) return false;
  if (!Number.isFinite(model.minimumAvailableMemoryMB) || model.minimumAvailableMemoryMB <= 0) return false;
  if (!Number.isFinite(model.estimatedRuntimeMemoryMB) || model.estimatedRuntimeMemoryMB <= 0) return false;
  if (!Number.isInteger(model.contextLength) || model.contextLength < 512 || model.contextLength > 8192) return false;
  return true;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Returns all compatible local-model candidates, best first. Keeping the
 * ordered list lets the loader safely retry a smaller approved model.
 */
export function rankKarabozModels({
  device,
  models,
  requiredCapability = 'chat',
  preferredTier,
  memoryReserveMB = KARABOZ_APP_MEMORY_RESERVE_MB,
}: SelectKarabozModelOptions): RankKarabozModelsResult {
  if (device.thermalState === 'critical') {
    return { models: [], reason: 'The device is too hot to safely start local AI. Let it cool and try again.' };
  }

  if (!Number.isFinite(memoryReserveMB) || memoryReserveMB < 0) {
    return { models: [], reason: 'The memory safety reserve is invalid; Karaboz has blocked model loading.' };
  }

  const usingLiveMemory = device.availableMemoryMB != null;
  const memoryBudgetMB = usingLiveMemory ? device.availableMemoryMB : device.modelMemoryBudgetMB;
  if (memoryBudgetMB == null || !Number.isFinite(memoryBudgetMB) || memoryBudgetMB <= 0) {
    return { models: [], reason: 'The device memory budget is unavailable. Karaboz will not guess.' };
  }

  // Unknown/fair thermal state stays at Standard. Advanced is allowed only
  // with a confirmed nominal thermal state and no power/memory warning.
  let tierCap: KarabozModelTier =
    device.thermalState === 'nominal' ? 'advanced' : 'standard';

  if (
    device.lowPowerMode === true ||
    device.lowMemory === true ||
    device.isLowRamDevice === true ||
    device.thermalState === 'serious'
  ) {
    tierCap = 'lite';
  }

  // A user-selected tier is a maximum, never permission to silently choose
  // a larger model if their requested tier is unavailable.
  if (preferredTier && TIER_RANK[preferredTier] < TIER_RANK[tierCap]) {
    tierCap = preferredTier;
  }

  const eligible = models.filter((model) => {
    if (!validateKarabozModelManifest(model)) return false;
    if (!model.supportedPlatforms.includes(device.platform)) return false;
    if (!model.capabilities.includes(requiredCapability)) return false;
    if (TIER_RANK[model.tier] > TIER_RANK[tierCap]) return false;
    if (memoryBudgetMB < model.minimumAvailableMemoryMB) return false;

    const requiredMemory =
      model.estimatedRuntimeMemoryMB + (usingLiveMemory ? memoryReserveMB : 0);
    return memoryBudgetMB >= requiredMemory;
  });

  eligible.sort((a, b) => {
    const tierDifference = TIER_RANK[b.tier] - TIER_RANK[a.tier];
    if (tierDifference !== 0) return tierDifference;
    const memoryDifference = a.estimatedRuntimeMemoryMB - b.estimatedRuntimeMemoryMB;
    if (memoryDifference !== 0) return memoryDifference;
    return a.fileSizeBytes - b.fileSizeBytes;
  });

  return {
    models: eligible,
    reason: eligible.length
      ? `Found ${eligible.length} compatible local model candidate(s); ${eligible[0].tier} is the best fit.`
      : 'No approved local model fits this device, capability, and safety profile.',
  };
}

export function selectKarabozModel(options: SelectKarabozModelOptions): KarabozModelSelection {
  const ranked = rankKarabozModels(options);
  return {
    model: ranked.models[0] ?? null,
    reason: ranked.reason,
  };
}
