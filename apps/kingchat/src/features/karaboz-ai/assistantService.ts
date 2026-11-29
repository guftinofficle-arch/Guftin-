import {
  karabozConversationStore,
  type KarabozConversation,
} from './conversationStore';
import { buildKarabozMultilingualPrompt } from './languageIntelligence';
import { karabozMemoryStore } from './memoryStore';
import type { KarabozLocalInferenceRuntime } from './runtime/contracts';
import { karabozLocalKnowledge } from './localKnowledge';
import { karabozTools, type KarabozToolName, type KarabozToolResult } from './aiTools';
import { karabozVoice } from './voiceService';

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

/** Local-only orchestration for chat, opt-in memory, knowledge retrieval and tools. */
export class KarabozAssistantService {
  constructor(private readonly runtime: KarabozLocalInferenceRuntime) {}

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
    const knowledgeMatches = await karabozLocalKnowledge.search(message, 4);
    const knowledgeContext = knowledgeMatches.length
      ? `Relevant user-imported local knowledge (cite document names; if no match, do not invent):\n${knowledgeMatches.map((item) => `[${item.documentName}] ${item.excerpt}`).join('\n')}`
      : '';
    const prompt = buildKarabozMultilingualPrompt({
      userMessage: message,
      recentMessages: priorMessages,
      memoryContext: [memoryContext, knowledgeContext].filter(Boolean).join('\n\n'),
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

  runTool(name: KarabozToolName, input: Record<string, unknown>): Promise<KarabozToolResult> {
    return karabozTools.execute(name, input);
  }

  speakAnswer(text: string, locale?: string): Promise<void> {
    return karabozVoice.speak(text, locale);
  }

  stop(): Promise<void> {
    return this.runtime.stopGeneration();
  }
}
