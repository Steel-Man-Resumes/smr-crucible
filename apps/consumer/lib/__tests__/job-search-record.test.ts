/**
 * The printable job search record (lib/job-search-record.ts): which days a
 * choice covers, which applications land inside them, and in what order. The
 * day-boundary cases run in named time zones, so they do not depend on the
 * machine that runs the tests. All data here is made up.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  addDays,
  buildJobSearchRecord,
  dayKeyOf,
  DEFAULT_RECORD_PRESET,
  formatDay,
  isDayKey,
  recordName,
  RECORD_PRESETS,
  resolveRange,
  stageOf,
  type RecordSourceRow,
} from "../job-search-record";
import { MESSAGES } from "../../messages";

const DENVER = "America/Denver"; // UTC-7 in winter, UTC-6 in summer
const AUCKLAND = "Pacific/Auckland"; // ahead of UTC

let n = 0;
function app(over: Partial<RecordSourceRow> = {}): RecordSourceRow {
  n++;
  return {
    id: `app-${String(n).padStart(3, "0")}`,
    job_title: "Warehouse Associate",
    company: "Example Warehouse Co",
    location: "Springfield",
    status: "applied",
    status_updated_at: "2026-03-10T18:00:00.000Z",
    applied_at: "2026-03-10T18:00:00.000Z",
    ...over,
  };
}

describe("day keys", () => {
  it("accepts real calendar days only", () => {
    assert.equal(isDayKey("2026-03-09"), true);
    assert.equal(isDayKey("2028-02-29"), true); // leap year
    assert.equal(isDayKey("2026-02-29"), false);
    assert.equal(isDayKey("2026-13-01"), false);
    assert.equal(isDayKey("03/09/2026"), false);
    assert.equal(isDayKey(""), false);
    assert.equal(isDayKey(null), false);
  });

  it("adds days across month and year ends", () => {
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2026-03-09", -29), "2026-02-08");
  });

  it("puts an instant on the person's local calendar day", () => {
    // 11:30 pm on March 9 in Denver is already March 10 in UTC.
    assert.equal(dayKeyOf("2026-03-10T05:30:00.000Z", DENVER), "2026-03-09");
    assert.equal(dayKeyOf("2026-03-10T05:30:00.000Z", "UTC"), "2026-03-10");
    // The same instant is the afternoon of March 10 in Auckland.
    assert.equal(dayKeyOf("2026-03-10T05:30:00.000Z", AUCKLAND), "2026-03-10");
    // 9:00 am on March 10 in Auckland is still March 9 in UTC.
    assert.equal(dayKeyOf("2026-03-09T20:00:00.000Z", AUCKLAND), "2026-03-10");
  });

  it("returns null for a missing or unreadable date", () => {
    assert.equal(dayKeyOf(null, DENVER), null);
    assert.equal(dayKeyOf(undefined, DENVER), null);
    assert.equal(dayKeyOf("", DENVER), null);
    assert.equal(dayKeyOf("not a date", DENVER), null);
  });

  it("falls back to the machine's own zone when the zone is unknown", () => {
    const d = new Date(2026, 2, 9, 23, 30); // local 11:30 pm, March 9
    assert.equal(dayKeyOf(d, "Not/A_Zone"), "2026-03-09");
    assert.equal(dayKeyOf(d), "2026-03-09");
    assert.equal(dayKeyOf(d, null), "2026-03-09");
  });
});

describe("resolveRange", () => {
  const today = "2026-03-09";

  it("defaults to the last 30 days and offers every choice once", () => {
    assert.equal(DEFAULT_RECORD_PRESET, "last30");
    assert.deepEqual([...RECORD_PRESETS], ["last7", "last30", "thisMonth", "lastMonth", "all", "custom"]);
  });

  it("last 7 and last 30 days end today and include today", () => {
    assert.deepEqual(resolveRange("last7", {}, today), { fromDay: "2026-03-03", toDay: "2026-03-09", swapped: false });
    assert.deepEqual(resolveRange("last30", {}, today), { fromDay: "2026-02-08", toDay: "2026-03-09", swapped: false });
  });

  it("this month runs from the 1st through today", () => {
    assert.deepEqual(resolveRange("thisMonth", {}, today), { fromDay: "2026-03-01", toDay: "2026-03-09", swapped: false });
    assert.deepEqual(resolveRange("thisMonth", {}, "2026-03-01"), { fromDay: "2026-03-01", toDay: "2026-03-01", swapped: false });
  });

  it("last month is the whole calendar month before, across a year end and a leap February", () => {
    assert.deepEqual(resolveRange("lastMonth", {}, today), { fromDay: "2026-02-01", toDay: "2026-02-28", swapped: false });
    assert.deepEqual(resolveRange("lastMonth", {}, "2027-01-15"), { fromDay: "2026-12-01", toDay: "2026-12-31", swapped: false });
    assert.deepEqual(resolveRange("lastMonth", {}, "2028-03-31"), { fromDay: "2028-02-01", toDay: "2028-02-29", swapped: false });
  });

  it("everything has no first day", () => {
    assert.deepEqual(resolveRange("all", {}, today), { fromDay: null, toDay: today, swapped: false });
  });

  it("custom uses the two typed days as they are", () => {
    assert.deepEqual(resolveRange("custom", { from: "2026-01-05", to: "2026-01-20" }, today), {
      fromDay: "2026-01-05", toDay: "2026-01-20", swapped: false,
    });
    assert.deepEqual(resolveRange("custom", { from: "2026-01-05", to: "2026-01-05" }, today), {
      fromDay: "2026-01-05", toDay: "2026-01-05", swapped: false,
    });
  });

  it("a reversed custom range is put in order and says so", () => {
    assert.deepEqual(resolveRange("custom", { from: "2026-01-20", to: "2026-01-05" }, today), {
      fromDay: "2026-01-05", toDay: "2026-01-20", swapped: true,
    });
  });

  it("an empty or unreadable custom day opens that end", () => {
    assert.deepEqual(resolveRange("custom", { from: "", to: "2026-01-20" }, today), { fromDay: null, toDay: "2026-01-20", swapped: false });
    assert.deepEqual(resolveRange("custom", { from: "2026-01-05", to: "" }, today), { fromDay: "2026-01-05", toDay: today, swapped: false });
    assert.deepEqual(resolveRange("custom", { from: "nope", to: null }, today), { fromDay: null, toDay: today, swapped: false });
    assert.deepEqual(resolveRange("custom", {}, today), { fromDay: null, toDay: today, swapped: false });
  });
});

describe("buildJobSearchRecord", () => {
  const march = { fromDay: "2026-03-01", toDay: "2026-03-09" };

  it("an empty list gives an empty record", () => {
    assert.deepEqual(buildJobSearchRecord([], march, DENVER), { rows: [], leftOutNoDate: 0, leftOutPastSaved: [], outsideRange: 0 });
    assert.deepEqual(buildJobSearchRecord(null, march, DENVER), { rows: [], leftOutNoDate: 0, leftOutPastSaved: [], outsideRange: 0 });
    assert.deepEqual(buildJobSearchRecord(undefined, march, DENVER), { rows: [], leftOutNoDate: 0, leftOutPastSaved: [], outsideRange: 0 });
  });

  it("includes both end days, to the last instant, in the person's zone", () => {
    // Denver is UTC-7 on March 1 and, after the clocks change on March 8, UTC-6 on March 9.
    const firstInstant = app({ id: "first-instant", applied_at: "2026-03-01T07:00:00.000Z" }); // 12:00:00 am Mar 1
    const justBefore = app({ id: "just-before", applied_at: "2026-03-01T06:59:59.999Z" }); // 11:59:59 pm Feb 28
    const lateLastDay = app({ id: "late-last-day", applied_at: "2026-03-10T05:30:00.000Z" }); // 11:30 pm Mar 9
    const lastInstant = app({ id: "last-instant", applied_at: "2026-03-10T05:59:59.999Z" }); // 11:59:59 pm Mar 9
    const justAfter = app({ id: "just-after", applied_at: "2026-03-10T06:00:00.000Z" }); // 12:00:00 am Mar 10
    const out = buildJobSearchRecord([justAfter, lastInstant, lateLastDay, justBefore, firstInstant], march, DENVER);
    assert.deepEqual(out.rows.map((r) => r.id), ["first-instant", "late-last-day", "last-instant"]);
    assert.deepEqual(out.rows.map((r) => r.appliedDay), ["2026-03-01", "2026-03-09", "2026-03-09"]);
    assert.equal(out.outsideRange, 2);
    assert.equal(out.leftOutNoDate, 0);
  });

  it("the same instants land on different days for a person in another zone", () => {
    // 11:30 pm March 9 in Denver is 6:30 pm March 10 in Auckland: outside a range that ends March 9.
    const late = app({ id: "late", applied_at: "2026-03-10T05:30:00.000Z" });
    assert.deepEqual(buildJobSearchRecord([late], march, DENVER).rows.map((r) => r.id), ["late"]);
    assert.deepEqual(buildJobSearchRecord([late], march, AUCKLAND).rows, []);
    assert.equal(buildJobSearchRecord([late], march, AUCKLAND).outsideRange, 1);
  });

  it("a one-day range keeps the whole day, on the short day when clocks change", () => {
    // March 8, 2026 is 23 hours long in Denver.
    const day = { fromDay: "2026-03-08", toDay: "2026-03-08" };
    const start = app({ id: "start", applied_at: "2026-03-08T07:00:00.000Z" }); // 12:00 am MST
    const end = app({ id: "end", applied_at: "2026-03-09T05:59:59.000Z" }); // 11:59:59 pm MDT
    const next = app({ id: "next", applied_at: "2026-03-09T06:00:00.000Z" }); // 12:00 am Mar 9 MDT
    const prev = app({ id: "prev", applied_at: "2026-03-08T06:59:59.000Z" }); // 11:59:59 pm Mar 7 MST
    assert.deepEqual(buildJobSearchRecord([next, end, start, prev], day, DENVER).rows.map((r) => r.id), ["start", "end"]);
  });

  it("leaves out rows with no applied date and counts them, whatever the range", () => {
    const saved = app({ id: "saved", status: "saved", applied_at: null });
    const missing = app({ id: "missing", status: "interviewing", applied_at: undefined });
    const blank = app({ id: "blank", applied_at: "" });
    const garbled = app({ id: "garbled", applied_at: "not a date" });
    const kept = app({ id: "kept", applied_at: "2026-03-05T18:00:00.000Z" });
    const out = buildJobSearchRecord([saved, missing, kept, blank, garbled], march, DENVER);
    assert.deepEqual(out.rows.map((r) => r.id), ["kept"]);
    assert.equal(out.leftOutNoDate, 4);
    assert.equal(out.outsideRange, 0);
    const everything = buildJobSearchRecord([saved, missing, kept, blank, garbled], { fromDay: null, toDay: "2026-03-09" }, DENVER);
    assert.deepEqual(everything.rows.map((r) => r.id), ["kept"]);
    assert.equal(everything.leftOutNoDate, 4);
  });

  it("names the no-date jobs at a later stage, and never saved or removed ones", () => {
    // "I got an interview" on a saved job never stamps an applied date, and the
    // tracker has no mark-applied control after the saved stage.
    const saved = app({ id: "saved", status: "saved", applied_at: null, company: "Example Grocery", job_title: "Stock Clerk" });
    const interview = app({ id: "interview", status: "interviewing", applied_at: null, company: "  Demo Auto   Shop ", job_title: "Lube Technician" });
    const offer = app({ id: "offer", status: "offered", applied_at: null, company: "", job_title: "Baker's Helper" });
    // Removing a saved job stores it as closed. It was never applied to, so it is counted, not named.
    const removed = app({ id: "removed", status: "rejected", applied_at: null, company: "Sample Bakery", job_title: "Baker" });
    const declined = app({ id: "declined", status: "declined", applied_at: null, company: "Example Moving Co", job_title: "Mover" });
    const titleOnly = app({ id: "title-only", status: "heard_back", applied_at: null, company: "Placeholder Landscaping LLC", job_title: "" });
    const nameless = app({ id: "nameless", status: "interviewing", applied_at: null, company: "  ", job_title: "" });
    const kept = app({ id: "kept", applied_at: "2026-03-05T18:00:00.000Z" });
    const out = buildJobSearchRecord([saved, interview, kept, offer, removed, declined, titleOnly, nameless], march, DENVER);
    assert.deepEqual(out.rows.map((r) => r.id), ["kept"]);
    assert.equal(out.leftOutNoDate, 7);
    assert.deepEqual(out.leftOutPastSaved, [
      { id: "interview", employer: "Demo Auto Shop", jobTitle: "Lube Technician" },
      { id: "offer", employer: "", jobTitle: "Baker's Helper" },
      { id: "title-only", employer: "Placeholder Landscaping LLC", jobTitle: "" },
    ]);
    // A job that has its date is never named, whatever its stage.
    const dated = app({ id: "dated", status: "interviewing", applied_at: "2026-03-06T18:00:00.000Z" });
    assert.deepEqual(buildJobSearchRecord([dated, saved], march, DENVER).leftOutPastSaved, []);
  });

  it("an open first day takes everything through the last day", () => {
    const old = app({ id: "old", applied_at: "2019-06-01T12:00:00.000Z" });
    const late = app({ id: "late", applied_at: "2026-03-10T12:00:00.000Z" });
    const out = buildJobSearchRecord([late, old], { fromDay: null, toDay: "2026-03-09" }, DENVER);
    assert.deepEqual(out.rows.map((r) => r.id), ["old"]);
    assert.equal(out.outsideRange, 1);
  });

  it("a reversed custom range, once resolved, selects the same rows as the range typed in order", () => {
    const rows = [
      app({ id: "a", applied_at: "2026-01-04T12:00:00.000Z" }),
      app({ id: "b", applied_at: "2026-01-05T12:00:00.000Z" }),
      app({ id: "c", applied_at: "2026-01-20T12:00:00.000Z" }),
      app({ id: "d", applied_at: "2026-01-21T12:00:00.000Z" }),
    ];
    const reversed = resolveRange("custom", { from: "2026-01-20", to: "2026-01-05" }, "2026-03-09");
    const ordered = resolveRange("custom", { from: "2026-01-05", to: "2026-01-20" }, "2026-03-09");
    assert.equal(reversed.swapped, true);
    assert.deepEqual(buildJobSearchRecord(rows, reversed, DENVER).rows.map((r) => r.id), ["b", "c"]);
    assert.deepEqual(buildJobSearchRecord(rows, reversed, DENVER), buildJobSearchRecord(rows, ordered, DENVER));
  });

  it("lists oldest first, by the instant and not by the order the tracker returned", () => {
    const rows = [
      app({ id: "third", applied_at: "2026-03-07T15:00:00.000Z" }),
      app({ id: "first", applied_at: "2026-03-02T15:00:00.000Z" }),
      app({ id: "second-late", applied_at: "2026-03-05T22:00:00.000Z" }),
      app({ id: "second-early", applied_at: "2026-03-05T14:00:00.000Z" }),
    ];
    const out = buildJobSearchRecord(rows, march, DENVER);
    assert.deepEqual(out.rows.map((r) => r.id), ["first", "second-early", "second-late", "third"]);
  });

  it("breaks an exact tie the same way every time: employer, then job title, then id", () => {
    const at = "2026-03-05T14:00:00.000Z";
    const rows = [
      app({ id: "z", company: "Example Bakery", job_title: "Baker", applied_at: at }),
      app({ id: "b", company: "Example Bakery", job_title: "Baker", applied_at: at }),
      app({ id: "c", company: "Example Bakery", job_title: "Assistant Baker", applied_at: at }),
      app({ id: "d", company: "Example Auto Shop", job_title: "Technician", applied_at: at }),
    ];
    const once = buildJobSearchRecord(rows, march, DENVER).rows.map((r) => r.id);
    const again = buildJobSearchRecord([...rows].reverse(), march, DENVER).rows.map((r) => r.id);
    assert.deepEqual(once, ["d", "c", "b", "z"]);
    assert.deepEqual(again, once);
  });

  it("does not change the list it was given", () => {
    const rows = [app({ id: "two", applied_at: "2026-03-07T15:00:00.000Z" }), app({ id: "one", applied_at: "2026-03-02T15:00:00.000Z" })];
    const before = JSON.stringify(rows);
    buildJobSearchRecord(rows, march, DENVER);
    assert.equal(JSON.stringify(rows), before);
  });

  it("carries the employer, title, location and stage as the tracker has them", () => {
    const row = app({
      id: "one",
      company: "  Example   Warehouse Co ",
      job_title: "Forklift Operator\n(2nd shift)",
      location: null,
      status: "interviewing",
      applied_at: "2026-03-03T18:00:00.000Z",
      status_updated_at: "2026-03-07T02:30:00.000Z", // 7:30 pm March 6 in Denver
    });
    assert.deepEqual(buildJobSearchRecord([row], march, DENVER).rows, [{
      id: "one",
      appliedDay: "2026-03-03",
      employer: "Example Warehouse Co",
      jobTitle: "Forklift Operator (2nd shift)",
      location: "",
      stage: "interviewing",
      stageDay: "2026-03-06",
    }]);
  });

  it("a record row has no place for notes or any other tracker field", () => {
    const row = {
      ...app({ id: "one", applied_at: "2026-03-03T18:00:00.000Z" }),
      notes: "PRIVATE NOTE TEXT",
      salary: "$20/hr",
      description: "PRIVATE DESCRIPTION TEXT",
      apply_url: "https://example.com/apply",
    } as RecordSourceRow;
    const out = buildJobSearchRecord([row], march, DENVER);
    assert.deepEqual(Object.keys(out.rows[0]).sort(), ["appliedDay", "employer", "id", "jobTitle", "location", "stage", "stageDay"]);
    assert.ok(!JSON.stringify(out).includes("PRIVATE"));
    assert.ok(!JSON.stringify(out).includes("example.com"));
  });
});

describe("stageOf", () => {
  it("keeps the tracker's own stages", () => {
    for (const s of ["saved", "applied", "heard_back", "interviewing", "offered"] as const) assert.equal(stageOf(s), s);
  });

  it("prints one neutral stage for both ways a row ends", () => {
    // The tracker's Remove button stores "rejected", so the record cannot say an employer turned the person down.
    assert.equal(stageOf("rejected"), "closed");
    assert.equal(stageOf("declined"), "closed");
  });

  it("never passes unknown status text through", () => {
    assert.equal(stageOf("something else"), "other");
    assert.equal(stageOf(""), "other");
    assert.equal(stageOf(null), "other");
    assert.equal(stageOf(undefined), "other");
  });
});

describe("recordName", () => {
  it("uses the account's name, trimmed", () => {
    assert.equal(recordName("  Pat   Example "), "Pat Example");
  });

  it("is null (a blank line to write on) when there is no name", () => {
    assert.equal(recordName(""), null);
    assert.equal(recordName("   "), null);
    assert.equal(recordName(null), null);
    assert.equal(recordName(undefined), null);
    assert.equal(recordName(42), null);
  });

  it("never returns an email address as a name", () => {
    assert.equal(recordName("pat@example.com"), null);
    assert.equal(recordName("Pat <pat@example.com>"), null);
  });
});

describe("formatDay", () => {
  it("writes the day in the reader's language", () => {
    assert.equal(formatDay("2026-03-09", "en"), "March 9, 2026");
    assert.equal(formatDay("2026-03-09", "es"), "9 de marzo de 2026");
    assert.equal(formatDay("2026-03-09", "en", "medium"), "Mar 9, 2026");
    assert.match(formatDay("2026-03-09", "es", "medium"), /^9 mar\.? 2026$/);
  });

  it("does not shift the day", () => {
    assert.equal(formatDay("2026-01-01", "en"), "January 1, 2026");
    assert.equal(formatDay("2026-12-31", "en"), "December 31, 2026");
  });

  it("is empty for something that is not a day", () => {
    assert.equal(formatDay("nope", "en"), "");
  });
});

describe("the record's words (messages/en and /es, refineryResume.jobSearchRecord)", () => {
  const CONSUMER = join(__dirname, "..", "..");
  const flat = (tree: unknown, out: string[] = []): string[] => {
    if (typeof tree === "string") out.push(tree);
    else if (tree && typeof tree === "object") for (const v of Object.values(tree)) flat(v, out);
    return out;
  };
  const words = {
    en: flat(MESSAGES.en.refineryResume.jobSearchRecord),
    es: flat(MESSAGES.es.refineryResume.jobSearchRecord),
  };

  it("has every stage the record can print, in both languages", () => {
    for (const locale of ["en", "es"] as const) {
      const stages = MESSAGES[locale].refineryResume.jobSearchRecord.stage as Record<string, string>;
      for (const s of ["saved", "applied", "heard_back", "interviewing", "offered", "closed", "other"]) {
        assert.ok(stages[s]?.trim(), `${locale} stage ${s}`);
      }
    }
  });

  it("has a label for every date choice, in both languages", () => {
    for (const locale of ["en", "es"] as const) {
      const presets = MESSAGES[locale].refineryResume.jobSearchRecord.preset as Record<string, string>;
      for (const p of RECORD_PRESETS) assert.ok(presets[p]?.trim(), `${locale} preset ${p}`);
    }
  });

  it("never says anyone checked the record or that it meets a requirement", () => {
    const en = /verif|certif|confirm|proof|prove|proves|official|satisf|complian|comply|meets|requirement|eligib|accepted|approved|guarantee|benefit|agency|program|caseworker|case manager|probation|parole/i;
    const es = /verific|certific|confirm|prueba|comprueba|demuestra|oficial|cumple|requisito|elegib|aceptad|aprobad|garant|beneficio|agencia|programa|trabajador social|libertad condicional|supervisi/i;
    for (const line of words.en) assert.ok(!en.test(line), `en: ${line}`);
    for (const line of words.es) assert.ok(!es.test(line), `es: ${line}`);
  });

  it("adds no words about a person's history", () => {
    const en = /felon|convict|criminal|record of arrest|arrest|incarcerat|prison|jail|offen[cs]e|offender|supervision|justice|background check|reentry|re-entry/i;
    const es = /delito|condena|antecedente|penal|arrest|encarcel|prisi[oó]n|c[aá]rcel|preso|supervisi|justicia|reinserci|reingreso/i;
    for (const line of words.en) assert.ok(!en.test(line), `en: ${line}`);
    for (const line of words.es) assert.ok(!es.test(line), `es: ${line}`);
  });

  it("uses no em dash or double hyphen, and names the product exactly", () => {
    for (const line of [...words.en, ...words.es]) {
      assert.ok(!/—|–|--/.test(line), line);
      if (/steel\s*man/i.test(line)) assert.ok(line.includes("Steel Man Resumes"), line);
    }
  });

  it("the tracker page offers the action only to the person, never under view-as", () => {
    const page = readFileSync(join(CONSUMER, "app", "(dashboard)", "dashboard", "applications", "page.tsx"), "utf8");
    assert.match(page, /const canPrintRecord = !!role && !role\.impersonating && !!ownerUid && role\.accountId === ownerUid;/);
    const uses = page.match(/<JobSearchRecordPanel\b/g) ?? [];
    assert.equal(uses.length, 1);
    assert.match(page, /\{canPrintRecord && apps\.length > 0 && \(\s*<JobSearchRecordPanel\b/);
    // The name comes from the account, and nothing else about the account is handed over.
    assert.match(page, /<JobSearchRecordPanel applications=\{apps\} accountName=\{sessionUser\?\.name\} \/>/);
  });

  it("the printed sheet says what its date is, in both languages", () => {
    // The stored date is the day the person pressed "I applied", which can be
    // later than the day they applied. The sheet must say so on paper, not
    // only on screen.
    const en = MESSAGES.en.refineryResume.jobSearchRecord as Record<string, any>;
    const es = MESSAGES.es.refineryResume.jobSearchRecord as Record<string, any>;
    assert.equal(en.col.applied, "Date marked applied");
    assert.equal(es.col.applied, "Fecha en que se marcó como postulada");
    assert.ok(en.dateMeaning.includes(en.col.applied) && /marked the job as applied/.test(en.dateMeaning));
    assert.ok(es.dateMeaning.includes(es.col.applied) && /marcó la vacante como postulada/.test(es.dateMeaning));
    assert.ok(!/entered/.test(en.ownRecord) && !/anotó/.test(es.ownRecord), "the date is not something the person typed in");
    const sheet = readFileSync(join(CONSUMER, "components", "apply", "JobSearchRecordSheet.tsx"), "utf8");
    assert.match(sheet, /<div className="jsr-foot">[\s\S]*t\("dateMeaning"\)[\s\S]*t\("signature"\)/);
  });

  it("the screen names the jobs that can never get a date, apart from saved ones", () => {
    const panel = readFileSync(join(CONSUMER, "components", "apply", "JobSearchRecordPanel.tsx"), "utf8");
    assert.match(panel, /const leftOutCounted = record\.leftOutNoDate - record\.leftOutPastSaved\.length;/);
    assert.match(panel, /t\("leftOut", \{ count: leftOutCounted \}\)/);
    assert.match(panel, /t\("leftOutLater", \{ count: record\.leftOutPastSaved\.length, jobs: leftOutLaterNames \}\)/);
    for (const locale of ["en", "es"] as const) {
      const line = MESSAGES[locale].refineryResume.jobSearchRecord.leftOutLater as string;
      assert.ok(line.includes("{jobs}") && /plural/.test(line), locale);
    }
  });

  it("the record sheet never reads the notes field or an email address", () => {
    const sheet = readFileSync(join(CONSUMER, "components", "apply", "JobSearchRecordSheet.tsx"), "utf8");
    const panel = readFileSync(join(CONSUMER, "components", "apply", "JobSearchRecordPanel.tsx"), "utf8");
    const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const src of [code(sheet), code(panel)]) {
      assert.ok(!/\bnotes\b/.test(src), "notes must not be read");
      assert.ok(!/\bemail\b/i.test(src), "email must not be read");
      assert.ok(!/\bsalary\b|\bdescription\b|\bapply_url\b/.test(src), "only the record's own fields");
    }
  });
});
