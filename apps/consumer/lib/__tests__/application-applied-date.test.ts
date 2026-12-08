/**
 * When a tracker row gets its applied date (fix 2026-12-08: a saved job moved
 * straight to an interview never got one, so it could not reach the printed
 * job search record).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appliedAtOnCreate, appliedAtOnStatusChange, STAGES_AFTER_APPLIED } from "../application-applied-date";

const NOW = "2026-03-09T18:00:00.000Z";

test("marking applied stamps now, as before, from any stage", () => {
  for (const prev of ["saved", "applied", "interviewing", undefined]) {
    assert.equal(appliedAtOnStatusChange("applied", undefined, prev), "applied_at = NOW()");
    assert.equal(appliedAtOnStatusChange("applied", null, prev), "applied_at = NOW()");
    assert.equal(appliedAtOnStatusChange("applied", "", prev), "applied_at = NOW()");
    // A date in the request body leaves the column alone (unchanged behavior).
    assert.equal(appliedAtOnStatusChange("applied", "2026-03-01", prev), null);
  }
});

test("a move from saved straight to a later stage stamps now only when there is no date yet", () => {
  for (const s of ["heard_back", "interviewing", "offered"]) {
    assert.equal(appliedAtOnStatusChange(s, undefined, "saved"), "applied_at = COALESCE(applied_at, NOW())", s);
    assert.equal(appliedAtOnStatusChange(s, "2026-03-01", "saved"), "applied_at = COALESCE(applied_at, NOW())", s);
  }
  assert.deepEqual([...STAGES_AFTER_APPLIED], ["heard_back", "interviewing", "offered"]);
});

test("a move between later stages never dates a job (an old undated job stays undated)", () => {
  // Review 2026-12-08: a job moved saved -> interviewing before this rule has
  // no date; moving it on to "offered" must not give it the offer day.
  const moves: Array<[string, string]> = [
    ["applied", "heard_back"], ["applied", "interviewing"], ["applied", "offered"],
    ["heard_back", "interviewing"], ["heard_back", "offered"], ["interviewing", "offered"],
    ["interviewing", "heard_back"], ["offered", "interviewing"],
    ["declined", "interviewing"], ["rejected", "interviewing"],
  ];
  for (const [prev, next] of moves) assert.equal(appliedAtOnStatusChange(next, undefined, prev), null, `${prev} -> ${next}`);
  assert.equal(appliedAtOnStatusChange("interviewing", undefined, undefined), null);
  assert.equal(appliedAtOnStatusChange("interviewing", undefined, "SAVED"), null);
});

test("saved, declined, removed and unknown statuses never touch the date", () => {
  for (const s of ["saved", "declined", "rejected", "hired", "", null, undefined, 3, "INTERVIEWING"]) {
    assert.equal(appliedAtOnStatusChange(s, undefined, "saved"), null, String(s));
  }
});

test("a new row gets a date only when it starts at applied or later", () => {
  for (const s of ["applied", "heard_back", "interviewing", "offered"]) assert.equal(appliedAtOnCreate(s, NOW), NOW, s);
  for (const s of ["saved", "declined", "rejected", undefined, null, ""]) assert.equal(appliedAtOnCreate(s, NOW), null, String(s));
});

test("the applications route uses both rules and no longer stamps by hand", () => {
  const route = readFileSync(join(__dirname, "..", "..", "app", "api", "applications", "route.ts"), "utf8");
  assert.match(route, /const previousStatus = existing\.status;[\s\S]*const appliedAtSet = appliedAtOnStatusChange\(body\.status, body\.applied_at, previousStatus\);\s*if \(appliedAtSet\) sets\.push\(appliedAtSet\);/);
  assert.match(route, /applied_at: appliedAtOnCreate\(body\.status, new Date\(\)\.toISOString\(\)\),/);
  assert.ok(!/body\.status === "applied" \? new Date/.test(route));
  assert.ok(!/sets\.push\(`applied_at = NOW\(\)`\)/.test(route));
});
