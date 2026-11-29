import { calculate } from './calculator';
export { calculate } from './calculator';
import { karabozLocalKnowledge } from './localKnowledge';
import { karabozConversationStore } from './conversationStore';

export type KarabozToolName = 'calculator' | 'local_knowledge_search' | 'conversation_search';
export interface KarabozToolResult { tool: KarabozToolName; ok: boolean; output: string }

/** A small allowlist. No eval, shell, arbitrary JS, network or unapproved app actions. */
export class KarabozToolRegistry {
  async execute(name: KarabozToolName, input: Record<string, unknown>): Promise<KarabozToolResult> {
    try {
      if (name === 'calculator') {
        const expression = String(input.expression ?? '');
        const value = calculate(expression);
        return { tool: name, ok: true, output: String(value) };
      }
      if (name === 'local_knowledge_search') {
        const query = String(input.query ?? '');
        const matches = await karabozLocalKnowledge.search(query, 5);
        return { tool: name, ok: true, output: matches.map((m) => `[${m.documentName}] ${m.excerpt}`).join('\n') || 'No matching local notes.' };
      }
      const query = String(input.query ?? '').toLocaleLowerCase().trim();
      if (!query) throw new Error('Search query is required.');
      const conversations = await karabozConversationStore.list();
      const matches = conversations.flatMap((conversation) => conversation.messages
        .filter((message) => message.content.toLocaleLowerCase().includes(query))
        .slice(0, 3)
        .map((message) => `[${conversation.title}] ${message.role}: ${message.content.slice(0, 500)}`));
      return { tool: name, ok: true, output: matches.slice(0, 10).join('\n') || 'No matching local conversations.' };
    } catch (error) {
      return { tool: name, ok: false, output: error instanceof Error ? error.message : 'Tool failed.' };
    }
  }
}

export const karabozTools = new KarabozToolRegistry();
