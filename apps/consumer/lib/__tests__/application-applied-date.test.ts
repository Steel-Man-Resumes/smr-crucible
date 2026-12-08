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

test("marking applied stamps now, as before", () => {
  assert.equal(appliedAtOnStatusChange("applied", undefined), "applied_at = NOW()");
  assert.equal(appliedAtOnStatusChange("applied", null), "applied_at = NOW()");
  assert.equal(appliedAtOnStatusChange("applied", ""), "applied_at = NOW()");
  // A date in the request body leaves the column alone (unchanged behavior).
  assert.equal(appliedAtOnStatusChange("applied", "2026-03-01"), null);
});

test("a later stage stamps now only when there is no date yet", () => {
  for (const s of ["heard_back", "interviewing", "offered"]) {
    assert.equal(appliedAtOnStatusChange(s, undefined), "applied_at = COALESCE(applied_at, NOW())", s);
    assert.equal(appliedAtOnStatusChange(s, "2026-03-01"), "applied_at = COALESCE(applied_at, NOW())", s);
  }
  assert.deepEqual([...STAGES_AFTER_APPLIED], ["heard_back", "interviewing", "offered"]);
});

test("saved, declined, removed and unknown statuses never touch the date", () => {
  for (const s of ["saved", "declined", "rejected", "hired", "", null, undefined, 3, "INTERVIEWING"]) {
    assert.equal(appliedAtOnStatusChange(s, undefined), null, String(s));
  }
});

test("a new row gets a date only when it starts at applied or later", () => {
  for (const s of ["applied", "heard_back", "interviewing", "offered"]) assert.equal(appliedAtOnCreate(s, NOW), NOW, s);
  for (const s of ["saved", "declined", "rejected", undefined, null, ""]) assert.equal(appliedAtOnCreate(s, NOW), null, String(s));
});

test("the applications route uses both rules and no longer stamps by hand", () => {
  const route = readFileSync(join(__dirname, "..", "..", "app", "api", "applications", "route.ts"), "utf8");
  assert.match(route, /const appliedAtSet = appliedAtOnStatusChange\(body\.status, body\.applied_at\);\s*if \(appliedAtSet\) sets\.push\(appliedAtSet\);/);
  assert.match(route, /applied_at: appliedAtOnCreate\(body\.status, new Date\(\)\.toISOString\(\)\),/);
  assert.ok(!/body\.status === "applied" \? new Date/.test(route));
  assert.ok(!/sets\.push\(`applied_at = NOW\(\)`\)/.test(route));
});
