/**
 * Three tiers, current generation (Troy 2026-12-14, the model plan), and what a
 * raw call to a 5.x model has to do differently. Offline: the network is stubbed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  MODEL_DEEP, MODEL_CHAT, MODEL_FAST, MODEL_TROY, modelForTier,
  FALLBACK_FAST, FALLBACK_CHAT, FALLBACK_DEEP,
  isCurrentClaude, anthropicCallParams, anthropicReplyText,
} from "../ai/models";
import { measureCost } from "../ai-usage-log";

const APP = join(__dirname, "..", "..");

test("every tier is a current-generation model, and each one has a verified price", () => {
  assert.equal(MODEL_DEEP, "claude-opus-5-5");
  assert.equal(MODEL_CHAT, "claude-sonnet-5-5");
  assert.equal(MODEL_FAST, "claude-haiku-5-5");
  assert.equal(MODEL_TROY, MODEL_CHAT);
  for (const tier of ["deep", "chat", "fast"] as const) {
    const model = modelForTier(tier);
    assert.equal(isCurrentClaude(model), true, model);
    assert.equal(measureCost(model, { inputTokens: 1_000_000, outputTokens: 0 }).status, "priced", model);
  }
  assert.equal(measureCost(MODEL_FAST, { inputTokens: 1_000_000, outputTokens: 1_000_000 }).costUsd, 0.6);
  assert.equal(measureCost(MODEL_DEEP, { inputTokens: 1_000_000, outputTokens: 1_000_000 }).costUsd, 24);
  assert.equal(measureCost(MODEL_CHAT, { inputTokens: 1_000_000, outputTokens: 1_000_000 }).costUsd, 12);
});

test("Luna fallbacks and the long-context threshold include cached prompt tokens", () => {
  for (const id of [FALLBACK_FAST, FALLBACK_CHAT, FALLBACK_DEEP]) assert.equal(id, "gpt-6-luna");
  const usage = { inputTokens: 270_000, cacheReadInputTokens: 2_000, outputTokens: 1000 };
  assert.equal(measureCost(FALLBACK_CHAT, usage).costUsd, .02752);
  assert.equal(measureCost(FALLBACK_CHAT, { ...usage, cacheReadInputTokens: 3000 }).costUsd, .05481);
});

test("a 5.x model gets room to think, low effort, and no temperature", () => {
  for (const model of [MODEL_DEEP, MODEL_CHAT, MODEL_FAST]) {
    const p = anthropicCallParams(model, 160, 0.2) as Record<string, unknown>;
    assert.equal(p.model, model);
    assert.equal(p.max_tokens, 4208, "160 words of answer, 30 percent tokenizer room, 4000 to think");
    assert.deepEqual(p.output_config, { effort: "low" });
    for (const k of ["temperature", "top_p", "top_k", "thinking", "tool_choice"]) assert.equal(k in p, false, `${model} ${k}`);
  }
  assert.equal(anthropicCallParams(MODEL_DEEP, 4000).max_tokens, 9200);
});

test("an older model id is sent exactly as before, temperature included", () => {
  assert.deepEqual(anthropicCallParams("claude-haiku-4-5", 4000, 0.2), { model: "claude-haiku-4-5", max_tokens: 4000, temperature: 0.2 });
  assert.deepEqual(anthropicCallParams("claude-opus-4-8", 300), { model: "claude-opus-4-8", max_tokens: 300 });
  for (const id of ["claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5", "gpt-6-luna", ""]) assert.equal(isCurrentClaude(id), false, id);
});

test("the reply is every text block, wherever the thinking block sits", () => {
  assert.equal(anthropicReplyText({ content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Led a crew " }, { type: "text", text: "of four." }] }), "Led a crew of four.");
  for (const bad of [null, undefined, {}, { content: null }, { content: "x" }, { content: [{ type: "thinking" }] }]) assert.equal(anthropicReplyText(bad), "");
});

type Sent = { url: string; body: Record<string, unknown> };
async function withStub<T>(replies: Array<{ status?: number; body: unknown }>, run: (sent: Sent[]) => Promise<T>): Promise<T> {
  const saved = { a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENAI_API_KEY, f: globalThis.fetch, e: console.error };
  process.env.ANTHROPIC_API_KEY = "stub-not-a-key";
  process.env.OPENAI_API_KEY = "stub-not-a-key";
  console.error = () => {};
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const reply = replies[Math.min(sent.length, replies.length - 1)];
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    const status = reply.status ?? 200;
    return { ok: status === 200, status, json: async () => reply.body, text: async () => "", body: { cancel: async () => {} } };
  }) as unknown as typeof fetch;
  try { return await run(sent); }
  finally {
    if (saved.a === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.a;
    if (saved.o === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved.o;
    globalThis.fetch = saved.f; console.error = saved.e;
  }
}
const claude = (text: string) => ({ body: { model: "x", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 9 } } });
const openai = (text: string) => ({ body: { model: "gpt-6-luna", choices: [{ message: { content: text } }], usage: { prompt_tokens: 5, completion_tokens: 9 } } });

test("callAI on each tier: the request a 5.x model accepts, and the words read past a thinking block", async () => {
  const { callAIWithProvider } = await import("../ai-call");
  for (const [model, cap] of [[MODEL_FAST, 160], [MODEL_CHAT, 900], [MODEL_DEEP, 4000]] as const) {
    await withStub([claude("One true line.")], async (sent) => {
      const out = await callAIWithProvider("sys", [{ role: "user", content: "u" }], cap, model, { endpoint: "test", temperature: 0.2 });
      assert.deepEqual(out, { text: "One true line.", provider: "anthropic", model });
      assert.equal(sent.length, 1);
      assert.equal(sent[0].url, "https://api.anthropic.com/v1/messages");
      assert.equal(sent[0].body.model, model);
      assert.equal(sent[0].body.max_tokens, Math.ceil(cap * 1.3) + 4000);
      assert.deepEqual(sent[0].body.output_config, { effort: "low" });
      assert.equal("temperature" in sent[0].body, false);
    });
  }
});

test("a decline (stop_reason refusal) is answered by the backup, never returned as empty words", async () => {
  const { callAIWithProvider } = await import("../ai-call");
  await withStub([{ body: { content: [], stop_reason: "refusal", stop_details: { category: "general_harms" }, usage: { input_tokens: 5, output_tokens: 0 } } }, openai("Backup line.")], async (sent) => {
    const out = await callAIWithProvider("sys", [{ role: "user", content: "u" }], 300, MODEL_DEEP, { endpoint: "test" });
    assert.equal(out.text, "Backup line.");
    assert.equal(out.provider, "openai");
    assert.equal(sent.length, 2);
    assert.equal(sent[1].body.model, "gpt-6-luna");
    assert.equal(sent[1].body.reasoning_effort, "none");
    assert.equal(sent[1].body.max_completion_tokens, 300);
    assert.equal("max_tokens" in sent[1].body, false);
  });
});

test("a decline on a one-provider call fails; it never reaches the other provider", async () => {
  const { callAI } = await import("../ai-call");
  await withStub([{ body: { content: [], stop_reason: "refusal", usage: { input_tokens: 5, output_tokens: 0 } } }, openai("must not be used")], async (sent) => {
    await assert.rejects(callAI("sys", [{ role: "user", content: "u" }], 300, MODEL_FAST, { endpoint: "spanish-reading", anthropicOnly: true }));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "https://api.anthropic.com/v1/messages");
  });
});

test("no file names an older Claude model (the price table keeps old rows so past usage stays priced)", () => {
  const mayName = new Set(["lib/ai-usage-log.ts"]);
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".next" || name === "__tests__" || name === "test") return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
  for (const file of [...walk(join(APP, "app")), ...walk(join(APP, "lib"))]) {
    const rel = relative(APP, file).split("\\").join("/");
    if (mayName.has(rel)) continue;
    const code = readFileSync(file, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.equal(/["'`]claude-(haiku|sonnet|opus)-[0-4](-|["'`])/.test(code), false, `${rel} names an older model: use a tier from lib/ai/models.ts`);
  }
});
