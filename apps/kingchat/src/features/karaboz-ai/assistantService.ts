import {
  karabozConversationStore,
  type KarabozConversation,
} from './conversationStore';
import { buildKarabozMultilingualPrompt } from './languageIntelligence';
import { karabozMemoryStore } from './memoryStore';
import type { KarabozLocalInferenceRuntime } from './runtime/contracts';\nimport { karabozLocalKnowledge } from './localKnowledge';\nimport { karabozTools, type KarabozToolName, type KarabozToolResult } from './aiTools';\nimport { karabozVoice } from './voiceService';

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
    const memoryContext = await karabozMemoryStore.buildContext();\n    const knowledgeMatches = await karabozLocalKnowledge.search(message, 4);\n    const knowledgeContext = knowledgeMatches.length\n      ? `Relevant user-imported local knowledge (cite document names; if no match, do not invent):\\n${knowledgeMatches.map((item) => `[${item.documentName}] ${item.excerpt}`).join('\\n')}`\n      : '';
    const prompt = buildKarabozMultilingualPrompt({
      userMessage: message,
      recentMessages: priorMessages,
      memoryContext: [memoryContext, knowledgeContext].filter(Boolean).join('\\n\\n'),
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

  runTool(name: KarabozToolName, input: Record<string, unknown>): Promise<KarabozToolResult> {\n    return karabozTools.execute(name, input);\n  }\n\n  speakAnswer(text: string, locale?: string): Promise<void> {\n    return karabozVoice.speak(text, locale);\n  }\n\n  stop(): Promise<void> {
    return this.runtime.stopGeneration();
  }
}
