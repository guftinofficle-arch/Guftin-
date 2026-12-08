import nacl from 'tweetnacl';
import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import type { DeviceIdentity, PublicDeviceKey } from './e2ee';

export const E2EE_MEDIA_V2_PREFIX = 'KC-MEDIA2:';
export const MEDIA_ENCRYPTION_CHUNK_BYTES = 1024 * 1024;
const TUS_CHUNK_BYTES = 6 * 1024 * 1024;
const NONCE_BYTES = nacl.secretbox.nonceLength;
const TAG_BYTES = nacl.secretbox.overheadLength;

type ChunkedMediaEnvelope = {
  version: 2;
  algorithm: 'XSalsa20-Poly1305-CHUNKED';
  keyAgreement: 'X25519-XSalsa20-Poly1305';
  ephemeralPublicKey: string;
  fileId: string;
  plainSize: number;
  chunkSize: number;
  chunkCount: number;
  mimeType: string;
  fileName: string;
  recipients: Record<string, { nonce: string; wrappedKey: string }>;
};

export type ChunkedMediaResult = {
  body: string;
  plainSize: number;
  encryptedSize: number;
  fileName: string;
  mimeType: string;
};

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');

const fromHex = (value: string): Uint8Array => {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error('Invalid media key encoding.');
  const result = new Uint8Array(value.length / 2);
  for (let index = 0; index < result.length; index += 1) {
    result[index] = parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return result;
};

const utf8 = (value: string): Uint8Array => {
  const binary = encodeURIComponent(value).replace(/%([0-9A-F]{2})/g, (_match, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  return Uint8Array.from(binary, character => character.charCodeAt(0));
};

const deriveChunkKey = (fileKey: Uint8Array, fileId: string, chunkIndex: number): Uint8Array => {
  const label = utf8('guftin-media-v2:' + fileId + ':' + chunkIndex);
  const material = new Uint8Array(fileKey.length + label.length);
  material.set(fileKey, 0);
  material.set(label, fileKey.length);
  const digest = nacl.hash(material);
  const key = new Uint8Array(digest.subarray(0, nacl.secretbox.keyLength));
  material.fill(0);
  label.fill(0);
  digest.fill(0);
  return key;
};

const cleanFileName = (value: string): string =>
  value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'attachment';

const readExact = async (handle: ReturnType<File['open']>, length: number): Promise<Uint8Array> => {
  const bytes = await handle.readBytes(length);
  if (bytes.length !== length) throw new Error('The encrypted media file is incomplete.');
  return bytes;
};

/**
 * Encrypts a local media file in bounded 1 MiB chunks. The encrypted file is
 * written incrementally to disk so large videos are never copied into one JS
 * ArrayBuffer. Each chunk has a separate derived key and secretbox nonce.
 */
export async function encryptMediaFileForDevices(
  source: File,
  destination: File,
  devices: PublicDeviceKey[],
  identity: DeviceIdentity,
  mimeType: string,
  fileName: string,
  onProgress?: (percentage: number) => void
): Promise<ChunkedMediaResult> {
  if (!source.exists || source.size <= 0) throw new Error('The selected media file is empty or unavailable.');
  if (!devices.length || !devices.some(device => device.id === identity.deviceId)) {
    throw new Error('This phone is missing from the secure conversation device list.');
  }
  for (const device of devices) {
    if (fromHex(device.public_key).length !== nacl.box.publicKeyLength) {
      throw new Error('A participant has an invalid encryption key. Ask them to update Guftin.');
    }
  }

  const plainSize = source.size;
  const chunkCount = Math.ceil(plainSize / MEDIA_ENCRYPTION_CHUNK_BYTES);
  const fileId = Crypto.randomUUID();
  const fileKey = Crypto.getRandomBytes(nacl.secretbox.keyLength);
  const ephemeral = nacl.box.keyPair();
  const recipients: ChunkedMediaEnvelope['recipients'] = {};
  let sourceHandle: ReturnType<File['open']> | null = null;
  let destinationHandle: ReturnType<File['open']> | null = null;

  try {
    for (const device of devices) {
      const nonce = Crypto.getRandomBytes(nacl.box.nonceLength);
      const wrappedKey = nacl.box(fileKey, nonce, fromHex(device.public_key), ephemeral.secretKey);
      recipients[device.id] = { nonce: toHex(nonce), wrappedKey: toHex(wrappedKey) };
      nonce.fill(0);
      wrappedKey.fill(0);
    }

    const envelope: ChunkedMediaEnvelope = {
      version: 2,
      algorithm: 'XSalsa20-Poly1305-CHUNKED',
      keyAgreement: 'X25519-XSalsa20-Poly1305',
      ephemeralPublicKey: toHex(ephemeral.publicKey),
      fileId,
      plainSize,
      chunkSize: MEDIA_ENCRYPTION_CHUNK_BYTES,
      chunkCount,
      mimeType,
      fileName: cleanFileName(fileName),
      recipients
    };

    if (destination.exists) destination.delete();
    destination.create();
    sourceHandle = source.open();
    destinationHandle = destination.open();

    for (let index = 0; index < chunkCount; index += 1) {
      const expectedLength = Math.min(MEDIA_ENCRYPTION_CHUNK_BYTES, plainSize - index * MEDIA_ENCRYPTION_CHUNK_BYTES);
      const plainChunk = await readExact(sourceHandle, expectedLength);
      const chunkKey = deriveChunkKey(fileKey, fileId, index);
      const nonce = Crypto.getRandomBytes(NONCE_BYTES);
      try {
        const sealed = nacl.secretbox(plainChunk, nonce, chunkKey);
        const frame = new Uint8Array(NONCE_BYTES + sealed.length);
        frame.set(nonce, 0);
        frame.set(sealed, NONCE_BYTES);
        await destinationHandle.writeBytes(frame);
        frame.fill(0);
        sealed.fill(0);
      } finally {
        plainChunk.fill(0);
        chunkKey.fill(0);
        nonce.fill(0);
      }
      onProgress?.(Math.round(((index + 1) / chunkCount) * 100));
    }

    const encryptedSize = destination.size;
    if (encryptedSize !== plainSize + chunkCount * (NONCE_BYTES + TAG_BYTES)) {
      throw new Error('The encrypted media file failed its size check.');
    }
    return {
      body: E2EE_MEDIA_V2_PREFIX + JSON.stringify(envelope),
      plainSize,
      encryptedSize,
      fileName: envelope.fileName,
      mimeType
    };
  } finally {
    sourceHandle?.close();
    destinationHandle?.close();
    fileKey.fill(0);
    ephemeral.secretKey.fill(0);
  }
}

/**
 * Decrypts and verifies each chunk before writing it to the destination file.
 * Version-1 media remains handled by decryptMediaForDevice in e2ee.ts.
 */
export async function decryptMediaFileForDevice(
  source: File,
  destination: File,
  body: string,
  identity: DeviceIdentity,
  onProgress?: (percentage: number) => void
): Promise<{ fileName: string; mimeType: string; plainSize: number }> {
  if (!body.startsWith(E2EE_MEDIA_V2_PREFIX)) throw new Error('Unsupported encrypted media message.');
  const envelope = JSON.parse(body.slice(E2EE_MEDIA_V2_PREFIX.length)) as ChunkedMediaEnvelope;
  if (
    envelope.version !== 2 ||
    envelope.algorithm !== 'XSalsa20-Poly1305-CHUNKED' ||
    envelope.keyAgreement !== 'X25519-XSalsa20-Poly1305' ||
    typeof envelope.fileId !== 'string' ||
    !Number.isSafeInteger(envelope.plainSize) ||
    envelope.plainSize <= 0 ||
    !Number.isSafeInteger(envelope.chunkSize) ||
    envelope.chunkSize !== MEDIA_ENCRYPTION_CHUNK_BYTES ||
    !Number.isSafeInteger(envelope.chunkCount) ||
    envelope.chunkCount !== Math.ceil(envelope.plainSize / envelope.chunkSize) ||
    !envelope.recipients
  ) throw new Error('Unsupported or invalid chunked media format.');

  const recipient = envelope.recipients[identity.deviceId];
  if (!recipient) throw new Error('This media was not encrypted for this device.');

  const fileKey = nacl.box.open(
    fromHex(recipient.wrappedKey),
    fromHex(recipient.nonce),
    fromHex(envelope.ephemeralPublicKey),
    fromHex(identity.secretKeyHex)
  );
  if (!fileKey || fileKey.length !== nacl.secretbox.keyLength) {
    fileKey?.fill(0);
    throw new Error('Could not open the media encryption key on this device.');
  }

  let sourceHandle: ReturnType<File['open']> | null = null;
  let destinationHandle: ReturnType<File['open']> | null = null;
  try {
    const expectedEncryptedSize = envelope.plainSize + envelope.chunkCount * (NONCE_BYTES + TAG_BYTES);
    if (!source.exists || source.size !== expectedEncryptedSize) {
      throw new Error('The encrypted media file is incomplete or has an invalid size.');
    }
    if (destination.exists) destination.delete();
    destination.create();
    sourceHandle = source.open();
    destinationHandle = destination.open();

    for (let index = 0; index < envelope.chunkCount; index += 1) {
      const expectedLength = Math.min(envelope.chunkSize, envelope.plainSize - index * envelope.chunkSize);
      const nonce = await readExact(sourceHandle, NONCE_BYTES);
      const sealed = await readExact(sourceHandle, expectedLength + TAG_BYTES);
      const chunkKey = deriveChunkKey(fileKey, envelope.fileId, index);
      try {
        const opened = nacl.secretbox.open(sealed, nonce, chunkKey);
        if (!opened || opened.length !== expectedLength) {
          opened?.fill(0);
          throw new Error('Media authentication failed. The file may be damaged or incomplete.');
        }
        await destinationHandle.writeBytes(opened);
        opened.fill(0);
      } finally {
        nonce.fill(0);
        sealed.fill(0);
        chunkKey.fill(0);
      }
      onProgress?.(Math.round(((index + 1) / envelope.chunkCount) * 100));
    }
    if (destination.size !== envelope.plainSize) throw new Error('The decrypted media did not pass its size check.');
    return { fileName: envelope.fileName, mimeType: envelope.mimeType, plainSize: envelope.plainSize };
  } finally {
    sourceHandle?.close();
    destinationHandle?.close();
    fileKey.fill(0);
  }
};

const toBase64 = (value: string): string => {
  const bytes = utf8(value);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const hasB = index + 1 < bytes.length;
    const hasC = index + 2 < bytes.length;
    const b = hasB ? bytes[index + 1] : 0;
    const c = hasC ? bytes[index + 2] : 0;
    output += alphabet[a >> 2];
    output += alphabet[((a & 3) << 4) | (b >> 4)];
    output += hasB ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
    output += hasC ? alphabet[c & 63] : '=';
  }
  bytes.fill(0);
  return output;
};

const makeTusHeaders = (accessToken: string, apiKey: string): Record<string, string> => ({
  Authorization: 'Bearer ' + accessToken,
  apikey: apiKey,
  'Tus-Resumable': '1.0.0'
});

/**
 * Uploads a disk-backed encrypted file with Supabase's TUS protocol. The TUS
 * upload URL is persisted by the caller; HEAD recovers the server offset after
 * app/network interruption, so retry continues instead of retransmitting all
 * completed chunks.
 */
export async function uploadResumableMediaFile(
  supabase: any,
  file: File,
  objectPath: string,
  mimeType: string,
  previousUploadUrl?: string,
  onUploadUrl?: (url: string) => Promise<void> | void,
  onProgress?: (uploadedBytes: number, totalBytes: number) => void
): Promise<void> {
  if (!file.exists || file.size <= 0) throw new Error('The encrypted upload file is missing or empty.');
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.access_token) throw new Error('Sign in again before uploading this media.');

  const apiUrl = new URL(supabase.supabaseUrl);
  const projectRef = apiUrl.hostname.endsWith('.supabase.co') ? apiUrl.hostname.split('.')[0] : '';
  const storageOrigin = projectRef
    ? 'https://' + projectRef + '.storage.supabase.co'
    : apiUrl.origin;
  const endpoint = storageOrigin + '/storage/v1/upload/resumable';
  const headers = makeTusHeaders(session.access_token, supabase.supabaseKey);
  let uploadUrl = previousUploadUrl || '';

  const createUpload = async (): Promise<string> => {
    const metadata = [
      'bucketName ' + toBase64('chat-media'),
      'objectName ' + toBase64(objectPath),
      'contentType ' + toBase64(mimeType),
      'cacheControl ' + toBase64('3600')
    ].join(',');
    const response = await expoFetch(endpoint, {
      method: 'POST',
      headers: {
        ...headers,
        'Upload-Length': String(file.size),
        'Upload-Metadata': metadata,
        'x-upsert': 'false'
      }
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      const reason = response.status === 413 || response.status === 400
        ? 'The storage server rejected this file size. The current project storage limit must be increased by its account owner.'
        : 'Could not start the secure upload (' + response.status + ').';
      throw new Error(detail ? reason + ' ' + detail.slice(0, 180) : reason);
    }
    const location = response.headers.get('Location');
    if (!location) throw new Error('The storage server did not return a resumable upload URL.');
    return new URL(location, endpoint).toString();
  };

  let offset = 0;
  if (uploadUrl) {
    const head = await expoFetch(uploadUrl, { method: 'HEAD', headers });
    if (head.status === 404 || head.status === 410) {
      uploadUrl = '';
    } else if (!head.ok) {
      throw new Error('Could not resume the previous upload (' + head.status + ').');
    } else {
      offset = Number(head.headers.get('Upload-Offset'));
      const serverLength = Number(head.headers.get('Upload-Length'));
      if (!Number.isSafeInteger(offset) || offset < 0 || serverLength !== file.size || offset > file.size) {
        throw new Error('The saved upload session no longer matches this media file.');
      }
    }
  }
  if (!uploadUrl) {
    uploadUrl = await createUpload();
    await onUploadUrl?.(uploadUrl);
    offset = 0;
  }

  onProgress?.(offset, file.size);
  while (offset < file.size) {
    const end = Math.min(offset + TUS_CHUNK_BYTES, file.size);
    const part = file.slice(offset, end, 'application/offset+octet-stream');
    const response = await expoFetch(uploadUrl, {
      method: 'PATCH',
      headers: {
        ...headers,
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Offset': String(offset)
      },
      body: part as any
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error('Secure media upload paused (' + response.status + '). ' + detail.slice(0, 160));
    }
    const nextOffset = Number(response.headers.get('Upload-Offset'));
    if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset || nextOffset > file.size) {
      throw new Error('The storage server returned an invalid upload position.');
    }
    offset = nextOffset;
    onProgress?.(offset, file.size);
  }
}
