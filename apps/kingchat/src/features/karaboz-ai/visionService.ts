import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export interface KarabozLocalVisionRuntime {
  isAvailable(): boolean;
  analyzeLocalImage(input: { localImageUri: string; prompt: string; maxTokens: number; onToken?: (token: string) => void }): Promise<string>;
}

/**
 * Vision boundary that accepts only user-selected local image URIs. A
 * multimodal model + projector and native llama.cpp image support must be
 * installed before this service can analyze images; the text-only runtime is
 * intentionally not misrepresented as a vision model.
 */
export class KarabozVisionService {
  constructor(private readonly runtime: KarabozLocalVisionRuntime | null = null) {}
  async chooseAndAnalyze(prompt = 'Describe this image clearly.'): Promise<string | null> {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) throw new Error('Photo library permission is required to select an image.');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsEditing: false, quality: 0.8, exif: false,
    });
    if (result.canceled || !result.assets[0]) return null;
    const asset = result.assets[0];
    if (!asset.uri.startsWith('file://')) throw new Error('Karaboz Vision accepts only a local image file.');
    if (!this.runtime?.isAvailable()) {
      throw new Error(`Local Vision is not enabled on this ${Platform.OS} build: a compatible multimodal GGUF model, projector and native image-inference backend are required.`);
    }
    return this.runtime.analyzeLocalImage({ localImageUri: asset.uri, prompt: prompt.slice(0, 1000), maxTokens: 512 });
  }
}
export const karabozVision = new KarabozVisionService();
