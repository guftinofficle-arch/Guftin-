import { requireOptionalNativeModule } from 'expo';

export interface KarabozNativeRuntimeInfo {
  availableMemoryMB: number | null;
  lowMemory: boolean | null;
  thermalState: 'nominal' | 'fair' | 'serious' | 'critical' | 'unknown';
  isLowRamDevice: boolean | null;
  acceleratedInferenceAvailable: boolean;
  supportedAbis: string[];
}

interface KarabozNativeModule {
  getRuntimeInfo(): Promise<KarabozNativeRuntimeInfo>;
  verifyModelFileSha256(localPath: string, expectedSha256: string): Promise<boolean>;
}

const nativeModule = requireOptionalNativeModule<KarabozNativeModule>('KarabozDevice');

export async function getKarabozNativeRuntimeInfo(): Promise<KarabozNativeRuntimeInfo | null> {
  if (!nativeModule) return null;
  try {
    return await nativeModule.getRuntimeInfo();
  } catch {
    return null;
  }
}

/** Native streaming SHA-256; fails closed when the native verifier is unavailable. */
export async function verifyKarabozModelFileSha256(localPath: string, expectedSha256: string): Promise<boolean> {
  if (!nativeModule) throw new Error('Karaboz native file verification is unavailable. Rebuild the app with the native module.');
  return nativeModule.verifyModelFileSha256(localPath, expectedSha256);
}
