import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Battery from 'expo-battery';
import type {
  KarabozDeviceProfile,
  KarabozThermalState,
} from './types';
import type { KarabozDeviceProfileProvider } from './runtime/contracts';
import { selectKarabozModel } from './modelSelector';
import { getKarabozNativeRuntimeInfo } from '../../../modules/karaboz-device/src';
import type { KarabozCapability, KarabozModelManifest, KarabozModelSelection } from './types';

const BYTES_PER_MB = 1024 * 1024;

/**
 * Expo modules provide stable identity/OS/RAM/power facts. A small local Expo
 * native module supplies live memory pressure, thermal state and accelerator
 * capability where the platform exposes them. The total-RAM budget is only a
 * fallback when that native module is unavailable.
 */
export function estimateKarabozModelMemoryBudgetMB(
  totalMemoryMB: number | null,
  deviceYearClass: number | null,
  lowPowerMode: boolean | null,
): number | null {
  if (totalMemoryMB == null || !Number.isFinite(totalMemoryMB) || totalMemoryMB <= 0) {
    return null;
  }

  const ageFactor =
    deviceYearClass != null && deviceYearClass < 2019 ? 0.12 : 0.18;
  const powerFactor = lowPowerMode === true ? 0.1 : ageFactor;
  const estimated = Math.floor(totalMemoryMB * powerFactor);

  // Avoid claiming an estimate can safely fit an arbitrarily large model.
  return Math.max(0, Math.min(estimated, 2048));
}

async function readLowPowerMode(): Promise<boolean | null> {
  try {
    return await Battery.isLowPowerModeEnabledAsync();
  } catch {
    return null;
  }
}

async function readAndroidMaxAppMemoryMB(): Promise<number | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const bytes = await Device.getMaxMemoryAsync();
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes === Number.MAX_SAFE_INTEGER) {
      return null;
    }
    return Math.floor(bytes / BYTES_PER_MB);
  } catch {
    return null;
  }
}

export class ExpoKarabozDeviceProfileProvider implements KarabozDeviceProfileProvider {
  async getProfile(): Promise<KarabozDeviceProfile> {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
      throw new Error('Karaboz device profiling is supported only on Android and iOS.');
    }

    const totalMemoryMB =
      typeof Device.totalMemory === 'number' && Device.totalMemory > 0
        ? Math.floor(Device.totalMemory / BYTES_PER_MB)
        : null;

    const [lowPowerMode, maxAppMemoryMB, nativeInfo] = await Promise.all([
      readLowPowerMode(),
      readAndroidMaxAppMemoryMB(),
      getKarabozNativeRuntimeInfo(),
    ]);

    const architectures = nativeInfo?.supportedAbis?.length
      ? nativeInfo.supportedAbis
      : Device.supportedCpuArchitectures;
    const architecture =
      architectures && architectures.length > 0
        ? architectures.join(', ')
        : null;

    const thermalState: KarabozThermalState = nativeInfo?.thermalState ?? 'unknown';
    const availableMemoryMB =
      nativeInfo?.availableMemoryMB != null && Number.isFinite(nativeInfo.availableMemoryMB)
        ? Math.max(0, nativeInfo.availableMemoryMB)
        : null;

    return {
      platform: Platform.OS,
      availableMemoryMB,
      totalMemoryMB,
      modelMemoryBudgetMB: estimateKarabozModelMemoryBudgetMB(
        totalMemoryMB,
        Device.deviceYearClass,
        lowPowerMode,
      ),
      architecture,
      thermalState,
      lowPowerMode,
      manufacturer: Device.manufacturer ?? null,
      modelName: Device.modelName ?? null,
      deviceYearClass: Device.deviceYearClass ?? null,
      isPhysicalDevice: Device.isDevice,
      maxAppMemoryMB,
      // The current llama.rn integration has not wired a runtime capability
      // probe. Android uses CPU and iOS acceleration remains opt-in.
      lowMemory: nativeInfo?.lowMemory ?? null,
      isLowRamDevice: nativeInfo?.isLowRamDevice ?? null,
      acceleratedInferenceAvailable: nativeInfo?.acceleratedInferenceAvailable ?? false,
    };
  }
}

export interface KarabozDeviceProfileMonitor {
  start(onProfile: (profile: KarabozDeviceProfile) => void, onError?: (error: unknown) => void): () => void;
}

/**
 * Refresh on launch/foreground and when battery saver changes. This keeps
 * model selection responsive without polling or waking the device repeatedly.
 */
export const karabozDeviceProfileMonitor: KarabozDeviceProfileMonitor = {
  start(onProfile, onError) {
    const provider = new ExpoKarabozDeviceProfileProvider();
    let stopped = false;
    let refreshInFlight = false;

    const refresh = async () => {
      if (stopped || refreshInFlight) return;
      refreshInFlight = true;
      try {
        const profile = await provider.getProfile();
        if (!stopped) onProfile(profile);
      } catch (error) {
        if (!stopped) onError?.(error);
      } finally {
        refreshInFlight = false;
      }
    };

    void refresh();
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    const powerSubscription = Battery.addLowPowerModeListener(() => {
      void refresh();
    });
    const refreshInterval = setInterval(() => {
      void refresh();
    }, 30_000);

    return () => {
      stopped = true;
      appStateSubscription.remove();
      powerSubscription.remove();
      clearInterval(refreshInterval);
    };
  },
};

export const karabozDeviceProfileProvider = new ExpoKarabozDeviceProfileProvider();

/** Profile the current handset and immediately run the local-only selector. */
export async function selectKarabozModelForCurrentDevice(input: {
  models: KarabozModelManifest[];
  requiredCapability?: KarabozCapability;
  preferredTier?: 'lite' | 'standard' | 'advanced';
}): Promise<{ profile: KarabozDeviceProfile; selection: KarabozModelSelection }> {
  const profile = await karabozDeviceProfileProvider.getProfile();
  const selection = selectKarabozModel({
    device: profile,
    models: input.models,
    requiredCapability: input.requiredCapability,
    preferredTier: input.preferredTier,
  });
  return { profile, selection };
}
