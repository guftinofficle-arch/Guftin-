import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';

const KEY_PREFIX = 'karaboz.local.key.';
const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
const utf8Encode = (value: string): Uint8Array => {\n  const binary = unescape(encodeURIComponent(value));\n  return Uint8Array.from(binary, (character) => character.charCodeAt(0));\n};\nconst utf8Decode = (bytes: Uint8Array): string => {\n  let binary = '';\n  const chunkSize = 8192;\n  for (let i = 0; i < bytes.length; i += chunkSize) {\n    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));\n  }\n  return decodeURIComponent(escape(binary));\n};\nconst unhex = (value: string): Uint8Array => {
  if (value.length % 2 !== 0 || !/^[a-f0-9]*$/i.test(value)) {
    throw new Error('Karaboz encrypted data is malformed.');
  }
  const result = new Uint8Array(value.length / 2);
  for (let i = 0; i < result.length; i += 1) {
    result[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return result;
};

/** AES is not emulated here: NaCl secretbox provides authenticated XSalsa20-Poly1305. */
export class EncryptedKarabozJsonStore<T> {
  constructor(
    private readonly storageKey: string,
    private readonly secureKeyName: string,
    private readonly fallback: T,
  ) {}

  async read(): Promise<T> {
    const encoded = await AsyncStorage.getItem(this.storageKey);
    if (!encoded) return this.cloneFallback();
    try {
      const envelope = JSON.parse(encoded) as { nonce: string; ciphertext: string };
      const nonce = unhex(envelope.nonce);
      const ciphertext = unhex(envelope.ciphertext);
      if (nonce.length !== nacl.secretbox.nonceLength) throw new Error('Invalid nonce.');
      const key = await this.getOrCreateKey();
      const plaintext = nacl.secretbox.open(ciphertext, nonce, key);
      if (!plaintext) throw new Error('Authentication failed.');
      const json = utf8Decode(plaintext);
      return JSON.parse(json) as T;
    } catch {
      throw new Error('Karaboz local data could not be decrypted. It was not overwritten.');
    }
  }

  async write(value: T): Promise<void> {
    const key = await this.getOrCreateKey();
    const nonce = Crypto.getRandomBytes(nacl.secretbox.nonceLength);
    const plaintext = utf8Encode(JSON.stringify(value));
    const ciphertext = nacl.secretbox(plaintext, nonce, key);
    await AsyncStorage.setItem(
      this.storageKey,
      JSON.stringify({ nonce: hex(nonce), ciphertext: hex(ciphertext) }),
    );
  }

  async clear(): Promise<void> {
    await AsyncStorage.removeItem(this.storageKey);
    await SecureStore.deleteItemAsync(KEY_PREFIX + this.secureKeyName);
  }

  private async getOrCreateKey(): Promise<Uint8Array> {
    const secureName = KEY_PREFIX + this.secureKeyName;
    const existing = await SecureStore.getItemAsync(secureName);
    if (existing) {
      const key = unhex(existing);
      if (key.length !== nacl.secretbox.keyLength) throw new Error('Invalid local encryption key.');
      return key;
    }
    const key = Crypto.getRandomBytes(nacl.secretbox.keyLength);
    await SecureStore.setItemAsync(secureName, hex(key), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    return key;
  }

  private cloneFallback(): T {
    return JSON.parse(JSON.stringify(this.fallback)) as T;
  }
}
