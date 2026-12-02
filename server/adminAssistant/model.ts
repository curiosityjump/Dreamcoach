/**
 * The model interface the Admin assistant uses. It is the same one as "Ask the data" (server/insights/model.ts,
 * Claude via server/insights/claude.ts: same model choice, adaptive thinking, refusal fallback), re-exported here
 * with the small helpers the assistant's own stand-in model needs.
 */
import type { ModelToolCall, ModelTurn } from '../insights/model.ts';
export { ModelError, toolResult, type ModelClient, type ModelMessage, type ModelRequest, type ModelToolCall, type ModelTurn } from '../insights/model.ts';

/** A tool as the Messages API takes it. */
export interface ToolDef { name: string; description: string; input_schema: Record<string, unknown> }

let seq = 0;
export const callTool = (name: string, input: unknown): ModelToolCall => ({ id: `adm_fake_${++seq}`, name, input });
export const toolTurn = (...calls: ModelToolCall[]): ModelTurn => ({ stop: 'tool_use', text: '', toolCalls: calls, content: calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })) });
export const textTurn = (text: string): ModelTurn => ({ stop: 'end', text, toolCalls: [], content: [{ type: 'text', text }] });
