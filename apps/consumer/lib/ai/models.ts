/**
 * Tiered AI model selection -- the single source of truth for which Claude model
 * each surface uses.
 *
 * Troy's doctrine (2026-06-08): use AIs intelligently. Match model power to the
 * stakes of the task, not one model everywhere.
 *
 *   DEEP  -> highest reasoning. High-stakes, one-shot synthesis where quality
 *            changes a real outcome: full career narrative, disclosure plan,
 *            tailored resume generation. Latency is acceptable here.
 *   CHAT  -> live t.ROY coaching. Fast + strong, streams in real time. The
 *            high-frequency surface; it has to feel like texting.
 *   FAST  -> mechanical work: extraction, classification, simplification,
 *            Mini Forge. Cheapest/fastest; reasoning depth is not the bottleneck.
 *
 * Troy 2026-12-14 (the model plan): three tiers, current generation only. Every
 * older model in use had a newer one in the same tier at a lower price, so
 * moving up a generation is the cost cut and no tier drops to save money.
 *
 * Pricing (per 1M tokens, input / output), read from Anthropic's pricing page 2026-12-13:
 *   Opus 5.5   $4 / $20      Sonnet 5.5   $2 / $10      Haiku 5.5   $0.10 / $0.50
 *   (was: Opus 4.8 $5 / $25, Sonnet 4.6 $3 / $15, Haiku 4.5 $1 / $5)
 *   Haiku 5.5 lists at $0.50 / $2.50 on a prompt over 100K tokens; nothing here sends one.
 *
 * Use the exact model aliases below -- do NOT append date suffixes.
 */

export const MODEL_DEEP = "claude-opus-5-5";
export const MODEL_CHAT = "claude-sonnet-5-5";
export const MODEL_FAST = "claude-haiku-5-5";

/**
 * The 5.x models think before they answer. What that changes for a raw call
 * (lib/ai-call.ts), all handled by anthropicCallParams() below:
 *  - the thinking counts toward max_tokens, so a cap sized for the answer alone
 *    (160 for a one-line "why") is spent before any words come back;
 *  - the same words count as about 30 percent more tokens than on a 4.x model;
 *  - any temperature is an HTTP 400, so it is not sent; effort is the dial.
 * Effort is "low" on every tier: these calls sit inside fixed route deadlines
 * (20 to 30 seconds on some deep-tier calls), and low is the quickest level.
 * Raise it per tier only after a measured run shows the time is there.
 */
export function isCurrentClaude(model: string): boolean {
  return /^claude-(sonnet|opus|haiku|fable|mythos)-5/.test(model);
}

export const THINKING_ROOM_TOKENS = 4000;
const TOKENIZER_ROOM = 1.3;

export type AnthropicCallParams = {
  model: string;
  max_tokens: number;
  temperature?: number;
  output_config?: { effort: "low" | "medium" | "high" };
};

/** model, max_tokens and the sampling or effort field for one Anthropic request. replyTokens is the size of the answer wanted. */
export function anthropicCallParams(model: string, replyTokens: number, temperature?: number): AnthropicCallParams {
  if (!isCurrentClaude(model)) {
    return { model, max_tokens: replyTokens, ...(typeof temperature === "number" ? { temperature } : {}) };
  }
  return {
    model,
    max_tokens: Math.ceil(replyTokens * TOKENIZER_ROOM) + THINKING_ROOM_TOKENS,
    output_config: { effort: "low" },
  };
}

/** The reply's words: every text block joined. The first block of a reply can be a thinking block. */
export function anthropicReplyText(data: unknown): string {
  const content = (data as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: "text"; text: string } => !!b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
}

/**
 * t.ROY chat: the in-app assistant (/api/assistant, including the org staff
 * path) and the Refinery coach (/api/coach). Troy 2026-10-01: every t.ROY chat
 * runs on Claude Sonnet 5.5.
 *
 * Its own constant on purpose. MODEL_CHAT is also the default for callAI() and
 * for fit-check and resume-fine-tune, which are not t.ROY chat (they moved to
 * the same model on 2026-12-14, through callAI's raw request). Build the model with
 * troyChatModel() in ./troy-chat, not anthropic(MODEL_TROY): Sonnet 5.5 rejects
 * the sampling settings the AI SDK sends by default.
 */
export const MODEL_TROY = "claude-sonnet-5-5";

export const OPENAI_LITE = "gpt-6-luna";

/** Chat Completions defaults to medium reasoning on Luna. Keep the answer budget for visible text. */
export function openAIChatParams(model: string, limit: number) {
  return {
    model,
    max_completion_tokens: limit,
    ...(model === OPENAI_LITE || model.startsWith(OPENAI_LITE + "-")
      ? { reasoning_effort: "none" as const }
      : { temperature: 0 }),
  };
}

/** OpenAI resilience fallbacks (Anthropic-primary failover doctrine, 2026-06-07). */
export const FALLBACK_DEEP = OPENAI_LITE;
export const FALLBACK_CHAT = OPENAI_LITE;
export const FALLBACK_FAST = OPENAI_LITE;

export type ModelTier = "deep" | "chat" | "fast";

/** Resolve a tier to its primary Claude model id. */
export function modelForTier(tier: ModelTier): string {
  switch (tier) {
    case "deep":
      return MODEL_DEEP;
    case "fast":
      return MODEL_FAST;
    case "chat":
    default:
      return MODEL_CHAT;
  }
}
