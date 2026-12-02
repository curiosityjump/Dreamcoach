/**
 * What "Ask the data" needs from an AI model, and nothing more: one turn at a time, with tools.
 * claude.ts implements it against the Anthropic API; fakeModel.ts implements it for tests and local runs.
 * Messages use the Messages API shapes (text, tool_use and tool_result blocks) so a turn's content can be sent
 * back unchanged.
 */
import type { ToolDef } from './tools.ts';

export interface ModelMessage { role: 'user' | 'assistant'; content: string | unknown[] }
export interface ModelToolCall { id: string; name: string; input: unknown }
export interface ModelTurn {
  stop: 'end' | 'tool_use' | 'refusal' | 'max_tokens' | 'other';
  /** The visible text of the turn. */
  text: string;
  toolCalls: ModelToolCall[];
  /** The turn's content exactly as the model returned it, to append to the conversation. */
  content: unknown[];
}
export interface ModelRequest { system: string; tools: ToolDef[]; messages: ModelMessage[]; signal?: AbortSignal }
export interface ModelClient { name: string; turn(req: ModelRequest): Promise<ModelTurn> }

export type ModelErrorKind = 'timeout' | 'rate_limited' | 'auth' | 'overloaded' | 'network' | 'bad_request' | 'other';
export class ModelError extends Error {
  constructor(public kind: ModelErrorKind, message: string) { super(message); }
}

export const toolResult = (id: string, content: string, isError = false) => ({ type: 'tool_result' as const, tool_use_id: id, content, ...(isError ? { is_error: true } : {}) });
