import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

export interface KarabozSpeechRecognitionAdapter {
  isAvailable(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  start(options: { locale?: string; onPartial?: (text: string) => void; onFinal: (text: string) => void; onError: (message: string) => void }): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Device TTS via the OS speech engine; voice availability and offline support
 * depend on the voice packs installed by the user. Recognition requires a
 * platform adapter and never silently uploads audio through this service.
 */
export class KarabozVoiceService {
  private recognizer: KarabozSpeechRecognitionAdapter | null = null;
  constructor(recognizer?: KarabozSpeechRecognitionAdapter) { this.recognizer = recognizer ?? null; }

  async speak(text: string, locale?: string): Promise<void> {
    const clean = text.trim().slice(0, 5000);
    if (!clean) return;
    await Speech.stop();
    await new Promise<void>((resolve, reject) => {
      Speech.speak(clean, {
        language: locale,
        onDone: resolve,
        onStopped: resolve,
        onError: (error) => reject(new Error(error.message)),
      });
    });
  }

  stopSpeaking(): Promise<void> { return Speech.stop(); }

  async startListening(input: { locale?: string; onPartial?: (text: string) => void; onFinal: (text: string) => void; onError: (message: string) => void }): Promise<void> {
    if (!this.recognizer || !(await this.recognizer.isAvailable())) {
      throw new Error('On-device speech recognition is not configured on this build yet.');
    }
    if (!(await this.recognizer.requestPermission())) throw new Error('Microphone/speech permission was not granted.');
    await this.recognizer.start(input);
  }

  async stopListening(): Promise<void> { await this.recognizer?.stop(); }

  get platform(): string { return Platform.OS; }
}
export const karabozVoice = new KarabozVoiceService();
