import { buildKarabozMultilingualPrompt, detectKarabozLanguageHint } from './languageIntelligence';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Karaboz language test failed: ${message}`);
}

assert(detectKarabozLanguageHint('السلام علیکم، آپ کیسے ہیں؟') === 'urdu', 'Urdu script');
assert(detectKarabozLanguageHint('مرحبا كيف حالك') === 'arabic', 'Arabic script');
assert(detectKarabozLanguageHint('नमस्ते') === 'hindi', 'Devanagari script');
assert(detectKarabozLanguageHint('你好') === 'chinese', 'Chinese script');
assert(detectKarabozLanguageHint('こんにちは') === 'japanese', 'Japanese script');
assert(detectKarabozLanguageHint('Привет') === 'cyrillic', 'Cyrillic script');
assert(detectKarabozLanguageHint('Hello') === 'latin', 'Latin script');

const prompt = buildKarabozMultilingualPrompt({
  userMessage: 'مجھے Guftin کے بارے میں بتاؤ',
  memoryContext: 'User-approved local memory:\n- Preferred language: Urdu',
});
assert(prompt.includes('Reply in the same language'), 'same-language instruction');
assert(prompt.includes('User-approved local memory'), 'memory context');
assert(prompt.includes('Karaboz:'), 'assistant prompt terminator');

console.log('Karaboz multilingual prompt tests passed (10 checks).');
