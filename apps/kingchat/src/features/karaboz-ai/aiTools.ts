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

/** Recursive-descent arithmetic parser: only numbers, parentheses and + - * / %. */
export function calculate(source: string): number {
  if (!source.trim() || source.length > 160) throw new Error('Enter a short arithmetic expression.');
  const tokens = source.match(/\d+(?:\.\d+)?|[()+\-*/%]/g) ?? [];
  if (tokens.join('') !== source.replace(/\s+/g, '')) throw new Error('Only basic arithmetic is supported.');
  let index = 0;
  const primary = (): number => {
    const token = tokens[index++];
    if (token === '+' || token === '-') return (token === '-' ? -1 : 1) * primary();
    if (token === '(') {
      const value = sum();
      if (tokens[index++] !== ')') throw new Error('Missing closing parenthesis.');
      return value;
    }
    const value = Number(token);
    if (!Number.isFinite(value)) throw new Error('Invalid number.');
    return value;
  };
  const product = (): number => {
    let value = primary();
    while (['*', '/', '%'].includes(tokens[index])) {
      const operator = tokens[index++];
      const right = primary();
      if ((operator === '/' || operator === '%') && right === 0) throw new Error('Cannot divide by zero.');
      value = operator === '*' ? value * right : operator === '/' ? value / right : value % right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index++];
      const right = product();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  };
  const result = sum();
  if (index !== tokens.length || !Number.isFinite(result)) throw new Error('Invalid arithmetic expression.');
  return result;
}
export const karabozTools = new KarabozToolRegistry();
