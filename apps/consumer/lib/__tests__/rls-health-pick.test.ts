import { test } from "node:test";
import assert from "node:assert/strict";
import { rlsHealthFor, RLS_HEALTH_CACHE_SECONDS } from "../rls-health-pick";

test("a platform admin always gets a fresh self-test", async () => {
  let fresh = 0, cached = 0;
  await rlsHealthFor(true, async () => { fresh++; return "f"; }, async () => { cached++; return "c"; });
  assert.equal(fresh, 1);
  assert.equal(cached, 0);
});

test("the public monitor reads the cached result and never runs the fresh test", async () => {
  let fresh = 0;
  const out = await rlsHealthFor(false, async () => { fresh++; return "f"; }, async () => "c");
  assert.equal(out, "c");
  assert.equal(fresh, 0);
});

test("the cache outlasts Neon's 5-minute sleep timer", () => {
  assert.ok(RLS_HEALTH_CACHE_SECONDS > 300);
});
