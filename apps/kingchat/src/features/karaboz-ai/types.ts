export type KarabozModelTier = 'lite' | 'standard' | 'advanced';

export type KarabozCapability =
  | 'chat'
  | 'vision'
  | 'speech-to-text'
  | 'text-to-speech'
  | 'embeddings';

export type KarabozThermalState =
  | 'nominal'
  | 'fair'
  | 'serious'
  | 'critical'
  | 'unknown';

export interface KarabozDeviceProfile {
  platform: 'android' | 'ios';
  /** Live free memory from the local native module; null when the platform cannot report it. */
  availableMemoryMB: number | null;
  /** Conservative estimate for model memory only; never presented as actual free RAM. */
  modelMemoryBudgetMB: number | null;
  /** Total physical RAM reported by the operating system. */
  totalMemoryMB: number | null;
  architecture: string | null;
  thermalState: KarabozThermalState;
  lowPowerMode: boolean | null;
  manufacturer: string | null;
  modelName: string | null;
  deviceYearClass: number | null;
  isPhysicalDevice: boolean;
  /** Android VM heap ceiling for diagnostics only; not a free-memory reading. */
  maxAppMemoryMB: number | null;
  lowMemory: boolean | null;
  isLowRamDevice: boolean | null;
  /** True only when the installed native runtime reports a supported accelerator. */
  acceleratedInferenceAvailable: boolean;
}

export interface KarabozModelManifest {
  id: string;
  version: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string;
  licenceUrl: string;
  tier: KarabozModelTier;
  capabilities: KarabozCapability[];
  supportedPlatforms: Array<'android' | 'ios'>;
  minimumAvailableMemoryMB: number;
  estimatedRuntimeMemoryMB: number;
  contextLength: number;
  downloadUrl: string;
}

export interface KarabozModelSelection {
  model: KarabozModelManifest | null;
  reason: string;
}
