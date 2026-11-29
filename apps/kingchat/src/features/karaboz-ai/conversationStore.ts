import { EncryptedKarabozJsonStore } from './encryptedLocalStore';

export type KarabozMessageRole = 'user' | 'assistant';
export interface KarabozMessage {
  id: string;
  role: KarabozMessageRole;
  content: string;
  createdAt: number;
}
export interface KarabozConversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: KarabozMessage[];
}
type ConversationData = { schemaVersion: 1; conversations: KarabozConversation[] };

const database = new EncryptedKarabozJsonStore<ConversationData>(
  'karaboz.local.conversations.v1',
  'conversations.v1',
  { schemaVersion: 1, conversations: [] },
);
const makeId = () => `kz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** All conversation text is encrypted before it is written to AsyncStorage. */
export class KarabozConversationStore {
  async list(): Promise<KarabozConversation[]> {
    const data = await database.read();
    return [...data.conversations].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async create(title = 'New conversation'): Promise<KarabozConversation> {
    const data = await database.read();
    const now = Date.now();
    const conversation = { id: makeId(), title, createdAt: now, updatedAt: now, messages: [] };
    data.conversations.unshift(conversation);
    await database.write(data);
    return conversation;
  }

  async appendMessage(
    conversationId: string,
    role: KarabozMessageRole,
    content: string,
  ): Promise<KarabozConversation> {
    if (!content.trim()) throw new Error('An empty message cannot be saved.');
    const data = await database.read();
    const conversation = data.conversations.find((item) => item.id === conversationId);
    if (!conversation) throw new Error('Karaboz conversation was not found.');
    const now = Date.now();
    conversation.messages.push({ id: makeId(), role, content, createdAt: now });
    conversation.updatedAt = now;
    if (conversation.messages.length === 1 && role === 'user') {
      conversation.title = content.trim().slice(0, 64);
    }
    await database.write(data);
    return conversation;
  }

  async rename(conversationId: string, title: string): Promise<void> {
    const clean = title.trim().slice(0, 80);
    if (!clean) throw new Error('Conversation title cannot be empty.');
    const data = await database.read();
    const item = data.conversations.find((entry) => entry.id === conversationId);
    if (!item) throw new Error('Karaboz conversation was not found.');
    item.title = clean;
    item.updatedAt = Date.now();
    await database.write(data);
  }

  async delete(conversationId: string): Promise<void> {
    const data = await database.read();
    data.conversations = data.conversations.filter((item) => item.id !== conversationId);
    await database.write(data);
  }

  async clearAll(): Promise<void> {
    await database.clear();
  }
}

export const karabozConversationStore = new KarabozConversationStore();
