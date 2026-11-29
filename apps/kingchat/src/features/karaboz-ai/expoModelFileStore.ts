import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import type { KarabozModelManifest } from './types';
import type { KarabozModelFileStore } from './runtime/contracts';\nimport { verifyKarabozModelFileSha256 } from '../../../modules/karaboz-device/src';

const ROOT = `${FileSystem.documentDirectory ?? ''}karaboz-models/`;
const RESUME_PREFIX = 'karaboz.model.resume.';
const MIN_FREE_SPACE_MARGIN = 64 * 1024 * 1024;

export interface KarabozModelFileStoreOptions {
  /** Must show model name, licence, size and storage use, then return explicit consent. */
  requestConsent: (model: KarabozModelManifest) => Promise<boolean>;
  /** Use a native streaming SHA-256 implementation; do not read multi-GB models into JS memory. */
  verifySha256File: (localPath: string, expectedSha256: string) => Promise<boolean>;
}

/**
 * App-private GGUF storage with resumable downloads. Integrity verification is
 * deliberately injected because hashing multi-gigabyte model files must be
 * streamed natively, not buffered in the React Native JS heap.
 */
export class ExpoKarabozModelFileStore implements KarabozModelFileStore {
  private downloading = false;

  constructor(private readonly options: KarabozModelFileStoreOptions) {
    if (!FileSystem.documentDirectory) {
      throw new Error('App-private document storage is unavailable on this platform.');
    }
  }

  async getLocalPath(modelId: string, version: string): Promise<string | null> {
    const path = this.modelPath(modelId, version);
    const info = await FileSystem.getInfoAsync(path);
    return info.exists && !info.isDirectory ? path : null;
  }

  async verifyFile(model: KarabozModelManifest, localPath: string): Promise<boolean> {
    const info = await FileSystem.getInfoAsync(localPath);
    if (!info.exists || info.isDirectory || info.size !== model.fileSizeBytes) return false;
    const verify = this.options.verifySha256File ?? verifyKarabozModelFileSha256;\n    return verify(localPath, model.sha256);
  }

  async downloadWithConsent(
    model: KarabozModelManifest,
    onProgress?: (receivedBytes: number, totalBytes: number) => void,
  ): Promise<string> {
    if (this.downloading) throw new Error('A Karaboz model download is already running.');
    if (!/^https:\/\//i.test(model.downloadUrl)) throw new Error('Only HTTPS model downloads are allowed.');
    if (!/^[a-z0-9._-]+$/i.test(model.id) || !/^[a-z0-9._-]+$/i.test(model.version)) {
      throw new Error('Unsafe model identifier.');
    }
    const accepted = await this.options.requestConsent(model);
    if (!accepted) throw new Error('Model download cancelled because consent was not granted.');

    this.downloading = true;
    const destination = this.modelPath(model.id, model.version);
    const resumeKey = RESUME_PREFIX + model.id + '.' + model.version;
    try {
      await FileSystem.makeDirectoryAsync(ROOT, { intermediates: true });
      const freeBytes = await FileSystem.getFreeDiskStorageAsync();
      if (freeBytes < model.fileSizeBytes + MIN_FREE_SPACE_MARGIN) {
        throw new Error('There is not enough free storage for this model and temporary download data.');
      }

      const savedResumeData = await AsyncStorage.getItem(resumeKey);
      const resumeData = savedResumeData ? JSON.parse(savedResumeData) : undefined;
      const partialPath = destination + '.part';
      const download = FileSystem.createDownloadResumable(
        model.downloadUrl,
        partialPath,
        { sessionType: FileSystem.FileSystemSessionType.BACKGROUND },
        (progress) => {
          onProgress?.(
            progress.totalBytesWritten,
            progress.totalBytesExpectedToWrite || model.fileSizeBytes,
          );
        },
        resumeData,
      );

      try {
        const result = await download.downloadAsync();
        if (!result?.uri) throw new Error('The model download did not finish.');
        const existing = await FileSystem.getInfoAsync(destination);\n        if (existing.exists) await FileSystem.deleteAsync(destination, { idempotent: true });\n        await FileSystem.moveAsync({ from: partialPath, to: destination });
        await AsyncStorage.removeItem(resumeKey);
        return destination;
      } catch (error) {
        const resumable = download.savable();
        await AsyncStorage.setItem(resumeKey, JSON.stringify(resumable));
        throw error;
      }
    } finally {
      this.downloading = false;
    }
  }

  async deleteModel(modelId: string, version: string): Promise<void> {
    const destination = this.modelPath(modelId, version);
    const paths = [destination, destination + '.part'];
    for (const path of paths) {
      const info = await FileSystem.getInfoAsync(path);
      if (info.exists) await FileSystem.deleteAsync(path, { idempotent: true });
    }
    await AsyncStorage.removeItem(RESUME_PREFIX + modelId + '.' + version);
  }

  private modelPath(modelId: string, version: string): string {
    if (!/^[a-z0-9._-]+$/i.test(modelId) || !/^[a-z0-9._-]+$/i.test(version)) {
      throw new Error('Unsafe model path component.');
    }
    return `${ROOT}${modelId}-${version}.gguf`;
  }
}
