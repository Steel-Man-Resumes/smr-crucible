import { test } from "node:test";
import assert from "node:assert/strict";
import { withholdRecordLines } from "../record-lines";

const SRC = `Line Cook | Harbor Grill | 2021 - 2023
Cooked for 200 covers a night.
Kitchen Worker | State Correctional Institution | 2017 - 2020
Forklift operator after release, 2020 - 2021`;

test("default holds record lines back and reports every one", () => {
  const r = withholdRecordLines(SRC, false);
  assert.ok(!/Correctional/.test(r.kept));
  assert.ok(r.kept.includes("Harbor Grill"));
  assert.equal(r.withheld.length, 1);
  assert.match(r.withheld[0], /State Correctional Institution/);
});

test("keep returns the person's text unchanged and withholds nothing", () => {
  const r = withholdRecordLines(SRC, true);
  assert.ok(r.kept.includes("State Correctional Institution"));
  assert.deepEqual(r.withheld, []);
});

test("nothing withheld when nothing matches", () => {
  const r = withholdRecordLines("Cashier | Corner Market | 2019 - 2022", false);
  assert.deepEqual(r.withheld, []);
});

test("a held-back entry takes its duty lines with it (blank-line layout)", () => {
  const src = `Line Cook | Harbor Grill | 2021 - 2023
Cooked for 200 covers a night.

Kitchen Worker | State Correctional Institution | 2017 - 2020
Prepped meals for 900 people a day. Trained 6 new kitchen workers.

Dishwasher | Corner Diner | 2015 - 2017
Kept the dish line running.`;
  const r = withholdRecordLines(src, false);
  assert.ok(!r.kept.includes("900"), "duty lines must not stay loose");
  assert.ok(!r.kept.includes("Trained 6"));
  assert.ok(r.kept.includes("Harbor Grill") && r.kept.includes("Corner Diner"));
  assert.match(r.withheld[0], /State Correctional Institution .*1 line under it/);
});

test("a held-back entry takes its duty lines with it (no blank lines)", () => {
  const src = `Line Cook | Harbor Grill | 2021 - 2023
- Cooked for 200 covers a night.
Kitchen Worker | County Jail | 2017 - 2020
- Prepped meals for 900 people a day.
- Trained 6 new kitchen workers.
Dishwasher | Corner Diner | 2015 - 2017
- Kept the dish line running.`;
  const r = withholdRecordLines(src, false);
  assert.ok(!r.kept.includes("900"));
  assert.ok(r.kept.includes("Cooked for 200") && r.kept.includes("Kept the dish line"));
  assert.match(r.withheld[0], /County Jail .*2 lines under it/);
});

test("a record phrase inside another entry removes only that line", () => {
  const src = `Forklift Operator | Northgate Freight | 2020 - 2022
- Moved 40 pallets a shift.
- Hired through a reentry program.`;
  const r = withholdRecordLines(src, false);
  assert.ok(r.kept.includes("Northgate Freight") && r.kept.includes("40 pallets"));
  assert.equal(r.withheld.length, 1);
});

// Review X3 (2026-12-17): whole entries, both directions, under the default (record lines held back).
test("an English job at Presidio Inc. is kept whole; custody entries naming a presidio are still held whole", () => {
  const job = "Help Desk Technician | Presidio Inc., 2021 - 2024\nResolved 40 tickets a week.\nTrained 5 new hires.";
  const r = withholdRecordLines(job, false);
  assert.deepEqual(r.withheld, []);
  assert.equal(r.kept, job);
  for (const held of [
    "Served time at the presidio federal, 2019 - 2021",
    "Cocinero | kitchen duty at Presidio Estatal, 2019 - 2021\nCooked for 300 people a day.",
    "Cumplí pena de presidio capital durante cinco inviernos.",
    "Cocinero | Presidio | 2019 - 2021\nPreparé 200 comidas al día.",
    "Estuve en el presidio por tres años",
  ]) {
    const h = withholdRecordLines(held, false);
    assert.ok(h.withheld.length > 0, held);
    assert.doesNotMatch(h.kept, /presidio/i, held);
  }
  // A dated header that names one takes its duty line with it.
  const entry = withholdRecordLines("Cocinero | kitchen duty at Presidio Estatal, 2019 - 2021\nCooked for 300 people a day.", false);
  assert.equal(entry.kept, "");
});

test("the before-the-fix list still holds the Presidio Inc. job (used only for older receipts)", () => {
  const job = "Help Desk Technician | Presidio Inc., 2021 - 2024\nResolved 40 tickets a week.";
  assert.equal(withholdRecordLines(job, false, { beforePresidioFix: true }).kept, "");
});
