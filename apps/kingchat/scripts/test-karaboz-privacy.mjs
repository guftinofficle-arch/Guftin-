import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const featureRoot = path.resolve(here, '../src/features/karaboz-ai');
const inspected = [
  'assistantService.ts',
  'runtime/llamaRuntime.ts',
  'conversationStore.ts',
  'memoryStore.ts',
  'encryptedLocalStore.ts',
  'localKnowledge.ts',
  'aiTools.ts',
  'voiceService.ts',
  'visionService.ts',
];
const contents = new Map(inspected.map((name) => [
  name,
  fs.readFileSync(path.join(featureRoot, name), 'utf8'),
]));
let checks = 0;
function assert(condition, message) {
  if (!condition) throw new Error('Karaboz privacy/offline regression failed: ' + message);
  checks += 1;
}
const forbidden = [
  ['HTTP fetch', /\bfetch\s*\(/i],
  ['Axios client', /\baxios\b/i],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/i],
  ['WebSocket client', /\bWebSocket\b/i],
  ['Supabase client import', /@supabase\/|createClient\s*\(/i],
  ['remote AI inference hostname', /api\.(?:openai|anthropic|groq)\.com|generativelanguage\.googleapis\.com/i],
  ['telemetry SDK', /\b(?:Sentry|Crashlytics|Amplitude|Mixpanel|PostHog)\b/i],
  ['sensitive console logging', /\bconsole\.(?:log|info|warn|error)\s*\(/i],
];
for (const [file, source] of contents) {
  for (const [label, pattern] of forbidden) {
    assert(!pattern.test(source), file + ' must not contain ' + label);
  }
}
const runtime = contents.get('runtime/llamaRuntime.ts');
assert(runtime.includes('Remote model paths are blocked'), 'inference runtime must reject remote model paths');
assert(runtime.includes('initLlama('), 'inference must use the local llama.cpp runtime');
const encrypted = contents.get('encryptedLocalStore.ts');
assert(encrypted.includes('nacl.secretbox(') && encrypted.includes('nacl.secretbox.open'), 'local records must use authenticated encryption');
assert(encrypted.includes('SecureStore.getItemAsync') && encrypted.includes('SecureStore.setItemAsync'), 'encryption keys must be stored in platform secure storage');
assert(encrypted.includes('WHEN_UNLOCKED_THIS_DEVICE_ONLY'), 'iOS key material must be device-only');
const memory = contents.get('memoryStore.ts');
assert(memory.includes('enabled: false'), 'local memory must default to disabled');
assert(/if\s*\(!data\.enabled\)/.test(memory), 'memory writes must require explicit opt-in');
assert(contents.get('conversationStore.ts').includes('EncryptedKarabozJsonStore'), 'conversation history must use encrypted local storage');
const knowledge = contents.get('localKnowledge.ts');
assert(knowledge.includes('DocumentPicker.getDocumentAsync'), 'knowledge import must be user-selected');
assert(knowledge.includes('2 * 1024 * 1024') && knowledge.includes('MAX_DOCUMENT_CHARS'), 'local document imports must remain size-bounded');
assert(knowledge.includes('FileSystem.readAsStringAsync'), 'knowledge retrieval must read the selected local file');
const vision = contents.get('visionService.ts');
assert(vision.includes("asset.uri.startsWith('file://')"), 'vision must reject non-local image URIs');
console.log('Karaboz privacy/offline boundary tests passed (' + checks + ' checks).');
