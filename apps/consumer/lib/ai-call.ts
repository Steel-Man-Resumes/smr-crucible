/**
 * Shared AI call helper -- Anthropic primary, OpenAI fallback.
 *
 * Troy's locked decision (2026-06-07): coaching/generation quality comes from
 * Anthropic, with OpenAI as a resilience fallback (the same failover doctrine
 * used across t.ROY). Default model: MODEL_CHAT (Sonnet 5.5). Fallback: GPT-6 Luna.
 *
 * The single switch point for all 8 consumer AI routes -- callers use callAI()
 * unchanged. A caller may pass an explicit `model` (e.g. MODEL_DEEP for the
 * high-stakes one-shot synthesis routes) without changing any other call site.
 * MOCK_AI is handled upstream in the routes (mock-ai.ts), so this helper is only
 * reached on real calls.
 *
 * AI_PROVIDER / AI_MODEL are the decision-log labels for the PRIMARY path. On a
 * fallback to OpenAI the underlying call differs from these labels; that is the
 * rare exception path and is logged to the server console.
 */

import { currentAiOperation } from './ai-operation-context';
import { MODEL_CHAT, FALLBACK_CHAT, openAIChatParams, anthropicCallParams, anthropicReplyText } from "./ai/models";
import { recordTokenUsage, type AiCallMeta } from "./ai-usage-log";

export const AI_PROVIDER = "anthropic";
export const AI_MODEL = MODEL_CHAT;
export const AI_FALLBACK_PROVIDER = "openai";
export const AI_FALLBACK_MODEL = FALLBACK_CHAT;

const ANTHROPIC_VERSION = "2023-06-01";

type Msg = { role: string; content: string };

/**
 * The provider answered, was billed, and declined to write (stop_reason
 * "refusal"). The usage row is already written, so the fallback path must not
 * add a second "failed, no usage" row for the same call.
 */
class AnthropicDeclined extends Error {
  readonly usageRecorded = true;
  constructor() { super("Anthropic declined the request"); }
}
const usageAlreadyRecorded = (err: unknown) => !!(err as { usageRecorded?: boolean } | null)?.usageRecorded;

async function callAnthropic(
  system: string,
  messages: Msg[],
  maxTokens: number,
  model: string,
  meta?: AiCallMeta,
  signal?: AbortSignal
): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set");

  // Anthropic takes `system` as a top-level field; messages must be user/assistant only.
  const body = {
    // A 5.x model gets room to think and effort low, and no temperature (a 400 there).
    // An older model id is sent exactly as before, temperature included.
    ...anthropicCallParams(model, maxTokens, meta?.temperature),
    ...(system ? { system } : {}),
    messages: messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
  };

  const operation = currentAiOperation();
  if (operation) operation.providerAttempted = true;
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Anthropic API error: ${response.status}`);
  }

  const data = await response.json();

  // A decline is an HTTP 200 with no usable words (stop_reason "refusal"). It is billed,
  // so its usage is recorded, as a failed call; then it is thrown so the OpenAI fallback
  // answers, where a fallback is allowed.
  const declined = data.stop_reason === "refusal";

  // Exact token accounting -- Anthropic reports real usage on every response.
  {
    await recordTokenUsage(
      "anthropic",
      data.model || model,
      {
        inputTokens: data.usage?.input_tokens ?? NaN,
        outputTokens: data.usage?.output_tokens ?? NaN,
        cacheCreationInputTokens: data.usage?.cache_creation_input_tokens ?? 0,
        cacheReadInputTokens: data.usage?.cache_read_input_tokens ?? 0,
      },
      declined ? { ...meta, outcome: 'failed' } : meta
    );
  }

  if (declined) throw new AnthropicDeclined();

  return anthropicReplyText(data);
}

async function callOpenAI(
  system: string,
  messages: Msg[],
  maxTokens: number,
  meta?: AiCallMeta,
  signal?: AbortSignal
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY not set");

  const allMessages: Msg[] = system
    ? [{ role: "system", content: system }, ...messages]
    : messages;

  const operation = currentAiOperation();
  if (operation) operation.providerAttempted = true;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      ...openAIChatParams(AI_FALLBACK_MODEL, maxTokens),
      messages: allMessages,
    }),
    signal,
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`OpenAI API error: ${response.status}`);
  }

  const data = await response.json();

  {
    await recordTokenUsage(
      "openai",
      data.model || AI_FALLBACK_MODEL,
      {
        inputTokens: (data.usage?.prompt_tokens ?? NaN) - (data.usage?.prompt_tokens_details?.cached_tokens ?? 0),
        cacheReadInputTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? NaN,
      },
      meta
    );
  }

  return data.choices[0]?.message?.content || "";
}

export async function callAI(
  system: string,
  messages: Msg[],
  maxTokens = 2048,
  model: string = AI_MODEL,
  meta?: AiCallMeta,
  signal?: AbortSignal
): Promise<string> {
  return (await callAIWithProvider(system, messages, maxTokens, model, meta, signal)).text;
}

/** callAI, plus which provider and model actually answered (for an honest decision log after a fallback). */
export async function callAIWithProvider(
  system: string,
  messages: Msg[],
  maxTokens = 2048,
  model: string = AI_MODEL,
  meta?: AiCallMeta,
  signal?: AbortSignal
): Promise<{ text: string; provider: string; model: string }> {
  const hasAnthropic = !!process.env.ANTHROPIC_API_KEY;
  const hasOpenAI = !!process.env.OPENAI_API_KEY;

  // One provider, named in the person's consent (record check, D11): no
  // fallback, and no console line carrying the provider's error text.
  if (meta?.anthropicOnly) {
    if (!hasAnthropic) throw new Error("ANTHROPIC_API_KEY not set");
    try { return { text: await callAnthropic(system, messages, maxTokens, model, meta, signal), provider: AI_PROVIDER, model }; }
    catch (error) { if (!usageAlreadyRecorded(error)) await recordTokenUsage('anthropic',model,{inputTokens:0,outputTokens:0},{...meta,outcome:'failed',usageMissing:true}); throw error; }
  }

  if (hasAnthropic) {
    try {
      return { text: await callAnthropic(system, messages, maxTokens, model, meta, signal), provider: AI_PROVIDER, model };
    } catch (err) {
      if (!usageAlreadyRecorded(err)) await recordTokenUsage('anthropic',model,{inputTokens:0,outputTokens:0},{...meta,outcome:'failed',usageMissing:true});
      // A caller-initiated abort (deadline) is intentional -- do NOT start a fresh
      // OpenAI call after the deadline already passed; propagate the abort.
      if (signal?.aborted) throw err;
      if (!hasOpenAI) throw err;
      console.error(
        "[ai-call] Anthropic failed, falling back to OpenAI:",
        "provider request failed"
      );
      return { text: await trackedOpenAI(system, messages, maxTokens, meta, signal), provider: AI_FALLBACK_PROVIDER, model: AI_FALLBACK_MODEL };
    }
  }

  if (hasOpenAI) return { text: await trackedOpenAI(system, messages, maxTokens, meta, signal), provider: AI_FALLBACK_PROVIDER, model: AI_FALLBACK_MODEL };

  throw new Error("No AI provider key set (ANTHROPIC_API_KEY or OPENAI_API_KEY)");
}

async function trackedOpenAI(system: string, messages: Msg[], maxTokens: number, meta?: AiCallMeta, signal?: AbortSignal): Promise<string> {
  try { return await callOpenAI(system,messages,maxTokens,meta,signal); }
  catch(error) { await recordTokenUsage('openai',AI_FALLBACK_MODEL,{inputTokens:0,outputTokens:0},{...meta,outcome:'failed',usageMissing:true}); throw error; }
}
