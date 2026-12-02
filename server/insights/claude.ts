/**
 * The one place "Ask the data" talks to the Claude API (kept small so it can be merged with any other wrapper).
 *
 * Reads ANTHROPIC_API_KEY from the environment; with no key there is no client and the feature is hidden.
 * Model: DC_AI_MODEL, default claude-opus-5-5. Thinking is adaptive (always on for this model); effort is set
 * explicitly. A request the model's safety layer declines is retried by the API on its default fallback model
 * (server-side fallbacks); if that also declines, the turn comes back as a refusal.
 */
import Anthropic from '@anthropic-ai/sdk';
import { ModelError, type ModelClient, type ModelRequest, type ModelTurn } from './model.ts';

export const INSIGHTS_MODEL = process.env.DC_AI_MODEL || 'claude-opus-5-5';
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_TOKENS = 16_000;

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown };

function toTurn(res: { stop_reason: string | null; content: unknown[] }): ModelTurn {
  const blocks = res.content as Block[];
  const stop = res.stop_reason === 'tool_use' ? 'tool_use' : res.stop_reason === 'refusal' ? 'refusal' : res.stop_reason === 'max_tokens' ? 'max_tokens' : res.stop_reason === 'end_turn' || res.stop_reason === 'stop_sequence' ? 'end' : 'other';
  return {
    stop,
    // On a refusal the content is not an answer: do not read it.
    text: stop === 'refusal' ? '' : blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim(),
    toolCalls: stop === 'refusal' ? [] : blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), name: String(b.name), input: b.input })),
    content: res.content,
  };
}

function toModelError(e: unknown): ModelError {
  if (e instanceof Anthropic.APIUserAbortError) return new ModelError('timeout', 'The request was stopped.');
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ModelError('timeout', 'The AI service took too long.');
  if (e instanceof Anthropic.RateLimitError) return new ModelError('rate_limited', 'The AI service is rate limiting this key.');
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ModelError('auth', 'The AI service rejected the key.');
  if (e instanceof Anthropic.BadRequestError) return new ModelError('bad_request', e.message);
  if (e instanceof Anthropic.InternalServerError) return new ModelError('overloaded', 'The AI service is having trouble.');
  if (e instanceof Anthropic.APIConnectionError) return new ModelError('network', 'The AI service could not be reached.');
  if (e instanceof Anthropic.APIError) return new ModelError('other', `AI service error ${e.status ?? ''}`.trim());
  return new ModelError('other', e instanceof Error ? e.message : 'Unknown error');
}

/** The Claude-backed model, or null when the server has no key. */
export function claudeModel(): ModelClient | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 1, timeout: REQUEST_TIMEOUT_MS });
  // Set once the API has turned down the optional extras, so later questions do not pay for the failed attempt.
  let plain = false;
  return {
    name: INSIGHTS_MODEL,
    async turn(req: ModelRequest): Promise<ModelTurn> {
      const base = {
        model: INSIGHTS_MODEL,
        max_tokens: MAX_TOKENS,
        system: req.system,
        tools: req.tools as unknown as Anthropic.Tool[],
        messages: req.messages as unknown as Anthropic.MessageParam[],
        thinking: { type: 'adaptive' as const },
        output_config: { effort: 'medium' as const },
      };
      const options = { signal: req.signal };
      try {
        if (!plain) {
          try {
            const res = await client.beta.messages.create(
              { ...base, tools: base.tools as unknown as Anthropic.Beta.BetaTool[], messages: base.messages as unknown as Anthropic.Beta.BetaMessageParam[], betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', cache_control: { type: 'ephemeral' } },
              options,
            );
            return toTurn(res);
          } catch (e) {
            // Refusal fallbacks and caching are extras. If this account or model does not take them, ask without.
            if (!(e instanceof Anthropic.BadRequestError)) throw e;
            // Only a complaint about the extras switches them off for good. Any other bad request (a prompt that is too
            // long, say) is retried once without them but does not turn them off for every later question.
            const aboutExtras = /fallback|beta|cache_control|output_config|effort|thinking|not supported|unsupported|unknown|extra inputs/i.test(e.message);
            console.warn(`AI service: retrying without fallbacks and caching (${e.message.slice(0, 200)})`);
            if (aboutExtras) plain = true;
          }
        }
        return toTurn(await client.messages.create(base, options));
      } catch (e) {
        throw toModelError(e);
      }
    },
  };
}
