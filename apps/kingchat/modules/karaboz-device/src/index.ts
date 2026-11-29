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
