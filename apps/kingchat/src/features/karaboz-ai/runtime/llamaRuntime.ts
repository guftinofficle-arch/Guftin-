import { Platform } from 'react-native';
import { initLlama, type LlamaContext } from 'llama.rn';
import type { KarabozLocalInferenceRuntime } from './contracts';

const KARABOZ_SYSTEM_PROMPT =
  'You are Karaboz AI, the private on-device assistant inside Guftin. ' +
  'Answer helpfully and accurately. Reply in the same language as the user, ' +
  'including Urdu or Roman Urdu when appropriate. Be clear when you are unsure. ' +
  'Do not claim to have internet access or current information unless it is provided in the prompt.';

const STOP_WORDS = [
  '</s>',
  '<|end|>',
  '<|eot_id|>',
  '<|end_of_text|>',
  '<|im_end|>',
  '<|end_of_turn|>',
];

const clampInteger = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, Math.floor(value)));

const toLocalFileUri = (path: string): string => {
  const trimmed = path.trim();
  if (!trimmed) throw new Error('Karaboz model path is empty.');
  if (/^https?:\/\//i.test(trimmed)) {
    throw new Error('Karaboz accepts only a model stored on this device. Remote model paths are blocked.');
  }
  if (trimmed.startsWith('file://')) return trimmed;
  if (!trimmed.startsWith('/')) {
    throw new Error('Karaboz requires an absolute app-private model file path.');
  }
  return `file://${trimmed}`;
};

/**
 * llama.cpp runtime for real, local inference on Android and iOS.
 *
 * No HTTP client, API key, remote inference URL, or cloud fallback exists in
 * this class. The only accepted model path is an absolute local file URI.
 */
export class LlamaKarabozRuntime implements KarabozLocalInferenceRuntime {
  private context: LlamaContext | null = null;
  private activeStop: (() => Promise<void>) | null = null;
  private activeRun: Promise<void> | null = null;
  private stopRequested = false;
  private loading = false;

  async loadModel(input: {
    localModelPath: string;
    contextLength: number;
    useAcceleration: boolean;
  }): Promise<void> {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
      throw new Error('Karaboz local inference is available only in the Android and iOS apps.');
    }
    if (this.loading) throw new Error('Karaboz is already loading a model.');
    if (this.activeRun) throw new Error('Stop the current Karaboz response before changing models.');

    this.loading = true;
    try {
      await this.unloadModel();
      const model = toLocalFileUri(input.localModelPath);
      const contextLength = clampInteger(input.contextLength, 1024, 8192);
      const canUseMetal = Platform.OS === 'ios' && input.useAcceleration;

      const commonOptions = {
        model,
        n_ctx: contextLength,
        n_batch: 256,
        n_parallel: 1,
        use_mlock: false,
        use_mmap: true,
        ctx_shift: true,
      } as const;

      try {
        this.context = await initLlama({
          ...commonOptions,
          // iOS Metal is opt-in. Android stays on the portable CPU backend in
          // this first integration; OpenCL/Hexagon are intentionally disabled.
          n_gpu_layers: canUseMetal ? 99 : 0,
        });
      } catch (acceleratedLoadError) {
        if (!canUseMetal) throw acceleratedLoadError;
        // A device/driver may expose Metal but still fail to load this model.
        // Retry locally on CPU; never fall back to a network model.
        this.context = await initLlama({
          ...commonOptions,
          n_gpu_layers: 0,
        });
      }
    } finally {
      this.loading = false;
    }
  }

  async generate(input: {
    prompt: string;
    maxTokens: number;
    onToken: (token: string) => void;
  }): Promise<void> {
    const context = this.context;
    if (!context) throw new Error('No Karaboz model is loaded on this device.');
    if (this.activeRun) throw new Error('Karaboz is already generating a response.');
    if (!input.prompt.trim()) throw new Error('Enter a message before asking Karaboz.');

    this.stopRequested = false;
    let resolveRun!: () => void;
    this.activeRun = new Promise<void>((resolve) => {
      resolveRun = resolve;
    });

    try {
      const request = await context.parallel.completion(
        {
          messages: [
            { role: 'system', content: KARABOZ_SYSTEM_PROMPT },
            { role: 'user', content: input.prompt },
          ],
          n_predict: clampInteger(input.maxTokens, 1, 1024),
          temperature: 0.7,
          top_p: 0.9,
          top_k: 40,
          stop: STOP_WORDS,
        },
        (_requestId, data) => {
          if (!this.stopRequested && data.token) input.onToken(data.token);
        },
      );

      this.activeStop = request.stop;
      if (this.stopRequested) await request.stop();
      await request.promise;
    } finally {
      this.activeStop = null;
      this.activeRun = null;
      resolveRun();
    }
  }

  async stopGeneration(): Promise<void> {
    this.stopRequested = true;
    if (this.activeStop) await this.activeStop();
  }

  async unloadModel(): Promise<void> {
    await this.stopGeneration();
    const activeRun = this.activeRun;
    if (activeRun) await activeRun;

    const context = this.context;
    this.context = null;
    if (context) await context.release();
  }

  isModelLoaded(): boolean {
    return this.context !== null;
  }
}

export const karabozLocalRuntime = new LlamaKarabozRuntime();
