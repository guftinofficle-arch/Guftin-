import type { KarabozMessage } from './conversationStore';

export type KarabozLanguageHint =
  | 'urdu' | 'arabic' | 'persian' | 'hindi' | 'bengali'
  | 'chinese' | 'japanese' | 'korean' | 'cyrillic' | 'latin' | 'unknown';

/**
 * Lightweight script hint only; the local LLM performs actual language
 * understanding. Script detection is not a translation or language-quality
 * guarantee and deliberately returns unknown for ambiguous text.
 */
export function detectKarabozLanguageHint(text: string): KarabozLanguageHint {
  if (/[\u0600-\u06FF]/.test(text)) {
    // Arabic-script Urdu commonly contains these letters; otherwise label as Arabic-script.
    return /[ٹڈڑںھہےچپژگکی]/.test(text) ? 'urdu' : 'arabic';
  }
  if (/[\u0900-\u097F]/.test(text)) return 'hindi';
  if (/[\u0980-\u09FF]/.test(text)) return 'bengali';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'chinese';
  if (/[\u3040-\u30FF]/.test(text)) return 'japanese';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'korean';
  if (/[\u0400-\u04FF]/.test(text)) return 'cyrillic';
  if (/[\u0600-\u06FF]/.test(text)) return 'persian';
  if (/[a-zA-Z]/.test(text)) return 'latin';
  return 'unknown';
}

/** Adds recent local turns and explicit memory to a single on-device prompt. */
export function buildKarabozMultilingualPrompt(input: {
  userMessage: string;
  recentMessages?: readonly KarabozMessage[];
  memoryContext?: string;
  maxHistoryMessages?: number;
}): string {
  const language = detectKarabozLanguageHint(input.userMessage);
  const history = (input.recentMessages ?? []).slice(-(input.maxHistoryMessages ?? 8));
  const transcript = history
    .map((message) => `${message.role === 'user' ? 'User' : 'Karaboz'}: ${message.content}`)
    .join('\n');
  const languageNote = language === 'unknown'
    ? 'Detect the user’s language from the message and reply in that same language.'
    : `The message appears to use the ${language} script/language family. Reply naturally in the user's language and preserve its script.`;
  return [
    'Conversation guidance: Understand multilingual and code-switched input. Do not translate unless asked. Reply in the same language and script as the latest user message. If the user mixes Urdu, Roman Urdu, Hindi or English, follow the dominant language and preserve familiar wording. Never claim perfect fluency; ask a concise clarification if meaning is unclear.',
    languageNote,
    input.memoryContext?.trim() ?? '',
    transcript ? `Recent conversation:\n${transcript}` : '',
    `User: ${input.userMessage}`,
    'Karaboz:',
  ].filter(Boolean).join('\n\n');
}
