import {
  karabozConversationStore,
  type KarabozConversation,
} from './conversationStore';
import { buildKarabozMultilingualPrompt } from './languageIntelligence';
import { karabozMemoryStore } from './memoryStore';
import type { KarabozLocalInferenceRuntime } from './runtime/contracts';

export interface AskKarabozInput {
  conversationId?: string;
  message: string;
  maxTokens?: number;
  onToken?: (token: string) => void;
}

export interface AskKarabozResult {
  conversation: KarabozConversation;
  answer: string;
}

/**
 * Connects the local model to encrypted local history, optional user-approved
 * memory and multilingual prompt assembly. Nothing in this service performs
 * network requests or uploads conversation content.
 */
export class KarabozAssistantService {
  constructor(
    private readonly runtime: KarabozLocalInferenceRuntime,
  ) {}

  async ask(input: AskKarabozInput): Promise<AskKarabozResult> {
    const message = input.message.trim();
    if (!message) throw new Error('Write a message before asking Karaboz.');

    let conversation: KarabozConversation;
    if (input.conversationId) {
      const found = (await karabozConversationStore.list()).find(
        (item) => item.id === input.conversationId,
      );
      if (!found) throw new Error('The selected Karaboz conversation does not exist.');
      conversation = found;
    } else {
      conversation = await karabozConversationStore.create();
    }

    const priorMessages = conversation.messages.slice(-8);
    await karabozConversationStore.appendMessage(conversation.id, 'user', message);
    const memoryContext = await karabozMemoryStore.buildContext();
    const prompt = buildKarabozMultilingualPrompt({
      userMessage: message,
      recentMessages: priorMessages,
      memoryContext,
      maxHistoryMessages: 8,
    });

    let answer = '';
    await this.runtime.generate({
      prompt,
      maxTokens: input.maxTokens ?? 512,
      onToken: (token) => {
        answer += token;
        input.onToken?.(token);
      },
    });

    if (answer.trim()) {
      conversation = await karabozConversationStore.appendMessage(
        conversation.id,
        'assistant',
        answer,
      );
    } else {
      const refreshed = (await karabozConversationStore.list()).find(
        (item) => item.id === conversation.id,
      );
      if (refreshed) conversation = refreshed;
    }
    return { conversation, answer };
  }

  stop(): Promise<void> {
    return this.runtime.stopGeneration();
  }
}
