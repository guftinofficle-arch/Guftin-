import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { EncryptedKarabozJsonStore } from './encryptedLocalStore';

export interface KarabozKnowledgeDocument {
  id: string;
  name: string;
  mimeType: string;
  addedAt: number;
  text: string;
}
type KnowledgeData = { schemaVersion: 1; documents: KarabozKnowledgeDocument[] };
const store = new EncryptedKarabozJsonStore<KnowledgeData>(
  'karaboz.local.knowledge.v1',
  'knowledge.v1',
  { schemaVersion: 1, documents: [] },
);
const id = () => `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const MAX_DOCUMENT_CHARS = 120_000;

/** Local text/Markdown knowledge base. Unsupported formats are rejected rather than silently OCR'd or uploaded. */
export class KarabozLocalKnowledge {
  async importTextDocument(): Promise<KarabozKnowledgeDocument | null> {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['text/plain', 'text/markdown', 'text/x-markdown', 'text/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets[0]) return null;
    const asset = picked.assets[0];
    const lower = asset.name.toLowerCase();
    if (!(lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.markdown'))) {
      throw new Error('For now, local knowledge accepts TXT and Markdown documents only. PDF, Word and scanned images are not imported.');
    }
    const info = await FileSystem.getInfoAsync(asset.uri);
    if (!info.exists || info.isDirectory || (info.size ?? 0) > 2 * 1024 * 1024) {
      throw new Error('The selected document is missing or larger than the 2 MB import limit.');
    }
    const text = (await FileSystem.readAsStringAsync(asset.uri)).replace(/\u0000/g, '').trim();
    if (!text) throw new Error('The selected document contains no readable text.');
    if (text.length > MAX_DOCUMENT_CHARS) throw new Error('The document is too long. Split it into smaller files.');
    const document: KarabozKnowledgeDocument = {
      id: id(), name: asset.name.slice(0, 160), mimeType: asset.mimeType ?? 'text/plain',
      addedAt: Date.now(), text,
    };
    const data = await store.read();
    data.documents.unshift(document);
    await store.write(data);
    return { ...document, text: '' };
  }

  async list(): Promise<Array<Omit<KarabozKnowledgeDocument, 'text'>>> {
    return (await store.read()).documents.map(({ text: _text, ...metadata }) => metadata);
  }

  async search(query: string, limit = 5): Promise<Array<{ documentName: string; excerpt: string; score: number }>> {
    const terms = [...new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])];
    if (!terms.length) return [];
    const results: Array<{ documentName: string; excerpt: string; score: number }> = [];
    for (const document of (await store.read()).documents) {
      const paragraphs = document.text.split(/\n{1,}/).map((part) => part.trim()).filter(Boolean);
      for (const paragraph of paragraphs) {
        const normalized = paragraph.toLocaleLowerCase();
        const score = terms.reduce((sum, term) => sum + (normalized.includes(term) ? 1 : 0), 0);
        if (score) results.push({ documentName: document.name, excerpt: paragraph.slice(0, 900), score });
      }
    }
    return results.sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit));
  }

  async remove(documentId: string): Promise<void> {
    const data = await store.read();
    data.documents = data.documents.filter((item) => item.id !== documentId);
    await store.write(data);
  }

  async clear(): Promise<void> { await store.clear(); }
}
export const karabozLocalKnowledge = new KarabozLocalKnowledge();
