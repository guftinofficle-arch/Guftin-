import type {
  KarabozCapability,
  KarabozDeviceProfile,
  KarabozModelManifest,
} from '../types';

export interface KarabozDeviceProfileProvider {
  getProfile(): Promise<KarabozDeviceProfile>;
}

export interface KarabozModelCatalog {
  listApprovedModels(capability: KarabozCapability): Promise<KarabozModelManifest[]>;
}

/**
 * Native inference adapter contract.
 *
 * Implementations must execute model inference from a local app-private file.
 * They must not accept an API key, remote inference URL, or network client.
 */
export interface KarabozLocalInferenceRuntime {
  loadModel(input: {
    localModelPath: string;
    contextLength: number;
    useAcceleration: boolean;
  }): Promise<void>;

  generate(input: {
    prompt: string;
    maxTokens: number;
    onToken: (token: string) => void;
  }): Promise<void>;

  stopGeneration(): Promise<void>;
  unloadModel(): Promise<void>;
  isModelLoaded(): boolean;
}

export interface KarabozModelFileStore {
  getLocalPath(modelId: string, version: string): Promise<string | null>;
  verifyFile(model: KarabozModelManifest, localPath: string): Promise<boolean>;
  downloadWithConsent(\n    model: KarabozModelManifest,\n    onProgress?: (receivedBytes: number, totalBytes: number) => void,\n  ): Promise<string>;
  deleteModel(modelId: string, version: string): Promise<void>;
}
