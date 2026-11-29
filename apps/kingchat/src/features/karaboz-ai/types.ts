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
  /** Available memory at selection time, not the device's advertised total RAM. */
  availableMemoryMB: number | null;
  totalMemoryMB: number | null;
  architecture: string | null;
  thermalState: KarabozThermalState;
  lowPowerMode: boolean;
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
  /** The app must explain the model size and storage requirement before downloading. */
  requiresDownloadConsent: boolean;
}
