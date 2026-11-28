/** Operational health and retention entry-point contracts, with no external services. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cronIntervalHours, summarizeOps } from "@crucible/core";
import { opsHealthResponse } from "../ops-health-response";
import { runAccountRetention } from "../account-retention";

test("each scheduled job goes stale at exactly two intervals, including a job with no success", () => {
  const schedule = JSON.parse(readFileSync(new URL("../../../../vercel.json", import.meta.url), "utf8"));
  const ages = Object.fromEntries(Object.keys(cronIntervalHours).map(job => [job, 0]));
  assert.deepEqual(Object.keys(ages).sort(), schedule.crons.map((cron: { path: string }) => cron.path.split("/").pop()).sort());
  for (const { path, schedule: expression } of schedule.crons) {
    const job = path.split("/").pop() as keyof typeof cronIntervalHours;
    const interval = expression.split(" ")[1] === "*" ? 1 : 24;
    assert.equal(cronIntervalHours[job], interval);
    assert.equal(summarizeOps({ ...ages, [job]: interval * 7200 - 1 }, 0, 3).ok, true);
    assert.equal(summarizeOps({ ...ages, [job]: interval * 7200 }, 0, 0).ok, false);
    assert.equal(summarizeOps({ ...ages, [job]: null }, 0, 0).ok, false);
  }
  assert.equal(summarizeOps(ages, 1, 0).ok, false);
});

test("anonymous monitors see exactly one key, including outages, auth failures and throttling", async () => {
  const deps = { secret: undefined as string | undefined, allowed: async () => true,
    health: async () => ({ ok: true, stuckDeletions: 0 }), admin: async () => false };
  const call = (headers: Record<string,string> = {}, overrides = {}) =>
    opsHealthResponse(new Request("https://example.test/api/health/ops", { headers }), { ...deps, ...overrides });
  for (const [response, status, ok] of [
    [await call(), 200, true],
    [await call({ cookie: "session=test" }), 200, true],
    [await call({ authorization: "Bearer undefined" }), 401, false],
    [await call({ authorization: "Bearer " }), 401, false],
    [await call({ cookie: "session=test" }, { admin: async () => true }), 401, false],
    [await call({}, { health: async () => { throw Error(); } }), 503, false],
    [await call({}, { allowed: async () => false }), 429, false],
  ] as const) {
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { ok });
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  const health = await deps.health();
  assert.deepEqual(await (await call({ authorization: "Bearer fixture" }, { secret: "fixture" })).json(), health);
  assert.deepEqual(await (await call({ cookie: "session=test" }, { secret: "fixture", admin: async () => true })).json(), health);
});

test("off skips all work, dry run only counts, live dispatches to warning and guarded shared erasure", async () => {
  const calls: string[] = [];
  const counts = { wouldWarn: 1, wouldDelete: 1, unknown: 4, excluded: 2 };
  const ops = {
    counts: async () => { calls.push("counts"); return counts; },
    candidates: async () => {
      calls.push("candidates");
      return [{ id: "a", action: "warn" as const }, { id: "b", action: "delete" as const }];
    },
    warn: async (id: string) => { calls.push("warn " + id); return true; },
    erase: async (id: string) => { calls.push("erase " + id); return true; },
  };
  for (const mode of [undefined, "off", "unexpected"]) assert.deepEqual(await runAccountRetention(mode, ops), { mode: "off" });
  assert.deepEqual(calls, []);
  assert.deepEqual(await runAccountRetention("dry_run", ops), { mode: "dry_run", ...counts });
  await assert.rejects(runAccountRetention("live", ops, null), /awaits approval/);
  assert.deepEqual(calls, ["counts"]);
  assert.deepEqual(await runAccountRetention("live", ops, { text: "test", subject: "test", html: "test" }),
    { mode: "live", warned: 1, deleted: 1 });
  assert.deepEqual(calls, ["counts", "candidates", "warn a", "erase b"]);
});
