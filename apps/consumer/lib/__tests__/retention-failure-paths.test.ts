/** Run the cron handler and shared erase against a synthetic database transport. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { databaseErrorCode, eraseUserData } from "@crucible/core";
import { GET as purge } from "../../app/api/cron/purge-auth-rate-limits/route";
import { runAccountRetention } from "../account-retention";

const fixtureDb = "postgresql://fixture@db.example.test/fixture";
const emptyResult = { command: "DELETE", fields: [], rows: [], rowCount: 0, rowAsArray: true };
function databaseFailure(code: string) {
  return Response.json({ code, message: "private fixture detail" }, { status: 400 });
}

test("heartbeat history cleanup failure preserves the successful rate-limit purge response", async t => {
  const queries: string[] = [];
  const errors = t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) => {
    const { query, params } = JSON.parse(String(init.body));
    queries.push(query);
    if (query.includes("DELETE FROM auth_rate_limit")) {
      return Response.json({ ...emptyResult, fields: [{ name: "one", dataTypeID: 23 }], rows: [["1"]], rowCount: 1 });
    }
    if (query.includes("DELETE FROM cron_run")) return databaseFailure("42P01");
    assert.match(query, /INSERT INTO cron_run/);
    assert.deepEqual(params, ["purge-auth-rate-limits", "true", null]);
    return Response.json(emptyResult);
  });
  // These fixture settings live only in this isolated Node test process.
  process.env.DATABASE_URL = fixtureDb;
  process.env.CRON_SECRET = "fixture";
  const response = await purge(new Request("https://example.test/api/cron/purge-auth-rate-limits", {
    headers: { authorization: "Bearer fixture" },
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.purged, 1);
  assert.equal(queries.length, 3);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [["[cron] heartbeat history purge unavailable"]]);
});

test("a serialization conflict retries the whole guarded transaction at most twice", async t => {
  process.env.DATABASE_URL = fixtureDb;
  const uid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  let errors: string[] = [];
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) => {
    attempts++;
    const { queries } = JSON.parse(String(init.body)) as { queries: { query: string; params: unknown[] }[] };
    assert.equal(new Headers(init.headers).get("Neon-Batch-Isolation-Level"), "Serializable");
    assert.match(queries[0].query, /set_config\('app.user_id'/);
    assert.match(queries[1].query, /smr_guard_retention_delete/);
    assert.equal(queries[1].params[0], uid);
    assert.match(queries[2].query, /INSERT INTO deletion_task/);
    assert.match(queries[queries.length - 1].query, /DELETE FROM users/);
    const code = errors.shift();
    return code ? databaseFailure(code) : Response.json({ results: queries.map(() => emptyResult) });
  });

  errors = ["40001", "40001"];
  await eraseUserData(uid, "retention");
  assert.equal(attempts, 3);

  attempts = 0;
  errors = ["40001", "40001", "40001"];
  await assert.rejects(eraseUserData(uid, "retention"), { code: "40001" });
  assert.equal(attempts, 3);

  for (const code of ["23503", "P0R01"]) {
    attempts = 0;
    errors = [code];
    await assert.rejects(eraseUserData(uid, "retention"), { code });
    assert.equal(attempts, 1);
  }
});

test("a retention batch preserves a diagnostic code without carrying account or provider details", async () => {
  const error = Object.assign(new Error("private fixture detail"), { code: "40001" });
  const ops = {
    counts: async () => ({ wouldWarn: 0, wouldDelete: 1, unknown: 0, excluded: 0 }),
    candidates: async () => [{ id: "fixture", action: "delete" as const }],
    warn: async () => false,
    erase: async () => { throw error; },
  };
  await assert.rejects(runAccountRetention("live", ops, { subject: "fixture", html: "fixture", text: "fixture" }),
    { message: "Retention batch had failed operations", code: "40001" });
  assert.equal(databaseErrorCode({ code: "private fixture detail" }), "unknown");
  assert.equal(databaseErrorCode(null), "unknown");
});
