import type {
  KarabozCapability,
  KarabozDeviceProfile,
  KarabozModelManifest,
  KarabozModelSelection,
  KarabozModelTier,
} from './types';

/**
 * Keep at least this much currently-free memory available for Guftin,
 * React Native, the operating system, and short-lived UI allocations.
 * This is a conservative starting value and must be tuned from device tests.
 */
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

/**
 * Selects the highest-quality compatible local model that fits the current
 * memory budget. This function never returns a remote/cloud inference option.
 *
 * Device probing is deliberately kept outside this pure selector so native
 * Android/iOS implementations can be tested independently.
 */
export function selectKarabozModel({
  device,
  models,
  requiredCapability = 'chat',
  preferredTier,
  memoryReserveMB = KARABOZ_APP_MEMORY_RESERVE_MB,
}: SelectKarabozModelOptions): KarabozModelSelection {
  if (device.thermalState === 'critical') {
    return {
      model: null,
      reason: 'The device is too hot to safely start local AI right now. Let it cool and try again.',
    };
  }

  const usingLiveMemory = device.availableMemoryMB != null;
  const memoryBudgetMB = usingLiveMemory ? device.availableMemoryMB : device.modelMemoryBudgetMB;
  if (memoryBudgetMB == null || !Number.isFinite(memoryBudgetMB) || memoryBudgetMB <= 0) {
    return {
      model: null,
      reason: 'The device memory budget could not be estimated safely. Karaboz will not guess and risk closing Guftin.',
    };
  }

  const conservativeTierCap: KarabozModelTier =
    device.lowPowerMode === true || device.lowMemory === true || device.isLowRamDevice === true || device.thermalState === 'serious'
      ? 'lite'
      : device.thermalState === 'nominal'
        ? 'advanced'
        : 'standard';

  const allowedTierRank = TIER_RANK[conservativeTierCap];
  const eligible = models.filter((model) => {
    if (!model.supportedPlatforms.includes(device.platform)) return false;
    if (!model.capabilities.includes(requiredCapability)) return false;
    if (TIER_RANK[model.tier] > allowedTierRank) return false;
    if (memoryBudgetMB < model.minimumAvailableMemoryMB) return false;

    const requiredMemory = model.estimatedRuntimeMemoryMB + (usingLiveMemory ? memoryReserveMB : 0);
    if (memoryBudgetMB < requiredMemory) return false;

    return true;
  });

  if (eligible.length === 0) {
    return {
      model: null,
      reason: 'No installed or approved local model fits the current device conditions. Try again later or choose a smaller model.',
    };
  }

  eligible.sort((a, b) => {
    const tierDifference = TIER_RANK[b.tier] - TIER_RANK[a.tier];
    if (tierDifference !== 0) return tierDifference;

    const memoryDifference = b.estimatedRuntimeMemoryMB - a.estimatedRuntimeMemoryMB;
    if (memoryDifference !== 0) return memoryDifference;

    return a.fileSizeBytes - b.fileSizeBytes;
  });

  const model = preferredTier
    ? eligible.find((candidate) => candidate.tier === preferredTier) ?? eligible[0]
    : eligible[0];

  return {
    model,
    reason: `Selected the ${model.tier} local model using the current device memory budget, power mode, and thermal profile.`,
  };
}
