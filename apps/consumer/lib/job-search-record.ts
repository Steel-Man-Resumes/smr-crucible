/**
 * The printable job search record: which applications go on it, in what order,
 * for which days. Pure rules only (no React, no database, no network), so every
 * one is unit-tested in lib/__tests__/job-search-record.test.ts.
 *
 * HOW DAYS WORK. A range is two calendar days ("2026-03-01" to "2026-03-31"),
 * both included. An application belongs to the calendar day its applied_at
 * instant falls on IN THE PERSON'S TIME ZONE. Days are compared as plain
 * "YYYY-MM-DD" text, never as instants, so there is no midnight to get wrong:
 * a job marked applied at 11:30 pm on the last day is on that day, and a
 * daylight-saving change cannot move it.
 *
 * WHAT NEVER GOES ON THE RECORD. The row type below has no notes field and no
 * field about a person's history. The record is built only from these fields,
 * so the page cannot print what this file never hands it.
 */

/** What the record reads from one tracker row. Nothing else is looked at. */
export interface RecordSourceRow {
  id: string;
  job_title: string;
  company: string;
  location?: string | null;
  status: string;
  status_updated_at?: string | null;
  applied_at?: string | null;
}

/**
 * The stage words the record can print. "closed" covers both ways a tracker
 * row ends: the tracker stores one value for "the employer said no" and for
 * "I took this off my list", so the record does not claim either one.
 */
export type RecordStage = "saved" | "applied" | "heard_back" | "interviewing" | "offered" | "closed" | "other";

export interface RecordRow {
  id: string;
  /** Local calendar day the application was marked applied, "YYYY-MM-DD". */
  appliedDay: string;
  employer: string;
  jobTitle: string;
  /** Empty when the tracker has no location for this job. */
  location: string;
  stage: RecordStage;
  /** Local calendar day the stage last changed, or null when unknown. */
  stageDay: string | null;
}

export type RecordPreset = "last7" | "last30" | "thisMonth" | "lastMonth" | "all" | "custom";

export const RECORD_PRESETS: readonly RecordPreset[] = ["last7", "last30", "thisMonth", "lastMonth", "all", "custom"];
export const DEFAULT_RECORD_PRESET: RecordPreset = "last30";

export interface RecordRange {
  /** First day included, or null for "from the beginning". */
  fromDay: string | null;
  /** Last day included. */
  toDay: string;
  /** True when a custom range came in backwards and was put in order. */
  swapped: boolean;
}

/** A job that is not on the record, named so the person can write it in. */
export interface LeftOutJob {
  id: string;
  employer: string;
  jobTitle: string;
}

export interface JobSearchRecord {
  rows: RecordRow[];
  /** Tracker rows with no usable applied date. They are never on the record. */
  leftOutNoDate: number;
  /**
   * The part of `leftOutNoDate` that is at a live later stage: jobs moved on
   * (to an interview, say) without ever being marked as applied. The tracker
   * has no way to give these a date afterward, so the screen names them.
   * Saved jobs and closed ones (which include saved jobs the person removed)
   * are not named: they stay a count.
   */
  leftOutPastSaved: LeftOutJob[];
  /** Rows with an applied date outside the range. */
  outsideRange: number;
}

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day written "YYYY-MM-DD". */
export function isDayKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DAY_KEY.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const keyOf = (y: number, monthIndex: number, d: number) => {
  // Date.UTC normalizes overflow (month 12, day 0), which is what month math wants.
  const dt = new Date(Date.UTC(y, monthIndex, d));
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
const partsOf = (dayKey: string) => {
  const m = DAY_KEY.exec(dayKey)!;
  return { y: Number(m[1]), monthIndex: Number(m[2]) - 1, d: Number(m[3]) };
};

/** The calendar day `days` after (or before, when negative) a day. */
export function addDays(dayKey: string, days: number): string {
  const { y, monthIndex, d } = partsOf(dayKey);
  return keyOf(y, monthIndex, d + days);
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat | null>();
function zoneFormatter(timeZone: string): Intl.DateTimeFormat | null {
  if (!zoneFormatters.has(timeZone)) {
    let formatter: Intl.DateTimeFormat | null = null;
    try {
      formatter = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      });
    } catch {
      formatter = null; // not a time zone this runtime knows
    }
    zoneFormatters.set(timeZone, formatter);
  }
  return zoneFormatters.get(timeZone) ?? null;
}

/**
 * The calendar day an instant falls on in a time zone (IANA name, for example
 * "America/Denver"). With no zone, or one the runtime does not know, the
 * runtime's own local zone is used. Returns null for a value that is not a date.
 */
export function dayKeyOf(instant: string | number | Date | null | undefined, timeZone?: string | null): string | null {
  if (instant === null || instant === undefined || instant === "") return null;
  const date = instant instanceof Date ? instant : new Date(instant);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return null;
  const formatter = timeZone ? zoneFormatter(timeZone) : null;
  if (formatter) {
    let y = "";
    let mo = "";
    let d = "";
    for (const part of formatter.formatToParts(date)) {
      if (part.type === "year") y = part.value;
      else if (part.type === "month") mo = part.value;
      else if (part.type === "day") d = part.value;
    }
    const key = `${y.padStart(4, "0")}-${mo}-${d}`;
    if (isDayKey(key)) return key;
  }
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The days a choice covers. `today` is the person's own calendar day
 * (dayKeyOf(new Date(), theirZone)).
 *  - last7 / last30: that many days ending today, today included.
 *  - thisMonth: the 1st of this month through today.
 *  - lastMonth: the whole calendar month before this one.
 *  - all: everything through today.
 *  - custom: the two typed days. An empty or unreadable "from" means from the
 *    beginning; an empty or unreadable "to" means today. Typed backwards, the
 *    two are put in order and `swapped` says so, so the screen can say so too.
 */
export function resolveRange(
  preset: RecordPreset,
  custom: { from?: string | null; to?: string | null },
  today: string
): RecordRange {
  const { y, monthIndex } = partsOf(today);
  switch (preset) {
    case "last7":
      return { fromDay: addDays(today, -6), toDay: today, swapped: false };
    case "last30":
      return { fromDay: addDays(today, -29), toDay: today, swapped: false };
    case "thisMonth":
      return { fromDay: keyOf(y, monthIndex, 1), toDay: today, swapped: false };
    case "lastMonth":
      return { fromDay: keyOf(y, monthIndex - 1, 1), toDay: keyOf(y, monthIndex, 0), swapped: false };
    case "custom": {
      const from = isDayKey(custom.from) ? custom.from : null;
      const to = isDayKey(custom.to) ? custom.to : today;
      if (from && from > to) return { fromDay: to, toDay: from, swapped: true };
      return { fromDay: from, toDay: to, swapped: false };
    }
    case "all":
    default:
      return { fromDay: null, toDay: today, swapped: false };
  }
}

/** The record's stage for a tracker status. Never the raw status text. */
export function stageOf(status: string | null | undefined): RecordStage {
  switch (status) {
    case "saved":
    case "applied":
    case "heard_back":
    case "interviewing":
    case "offered":
      return status;
    case "declined":
    case "rejected":
      return "closed";
    default:
      return "other";
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/**
 * The rows for the record: applications whose applied day is inside the range
 * (both end days included), oldest first. A row with no applied date, or one
 * that cannot be read as a date, is counted in `leftOutNoDate` and never
 * listed, whatever the range. Those of them at a live later stage
 * are also named in `leftOutPastSaved`.
 */
export function buildJobSearchRecord(
  source: readonly RecordSourceRow[] | null | undefined,
  range: Pick<RecordRange, "fromDay" | "toDay">,
  timeZone?: string | null
): JobSearchRecord {
  const kept: Array<RecordRow & { at: number }> = [];
  let leftOutNoDate = 0;
  const leftOutPastSaved: LeftOutJob[] = [];
  let outsideRange = 0;
  for (const row of source ?? []) {
    const appliedDay = dayKeyOf(row.applied_at, timeZone);
    if (!appliedDay) {
      leftOutNoDate++;
      // "closed" is not named: it is also what a saved job becomes when the
      // person removes it, and those were never applied to.
      const stage = stageOf(row.status);
      const employer = text(row.company);
      const jobTitle = text(row.job_title);
      if (stage !== "saved" && stage !== "closed" && (employer || jobTitle)) {
        leftOutPastSaved.push({ id: row.id, employer, jobTitle });
      }
      continue;
    }
    if ((range.fromDay && appliedDay < range.fromDay) || appliedDay > range.toDay) {
      outsideRange++;
      continue;
    }
    kept.push({
      id: row.id,
      appliedDay,
      employer: text(row.company),
      jobTitle: text(row.job_title),
      location: text(row.location),
      stage: stageOf(row.status),
      stageDay: dayKeyOf(row.status_updated_at, timeZone),
      at: new Date(row.applied_at as string).getTime(),
    });
  }
  kept.sort(
    (a, b) =>
      a.at - b.at ||
      a.employer.localeCompare(b.employer) ||
      a.jobTitle.localeCompare(b.jobTitle) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
  return { rows: kept.map(({ at: _at, ...row }) => row), leftOutNoDate, leftOutPastSaved, outsideRange };
}

/**
 * The name for the record's header, or null when the record should print a
 * blank line to write on. An account whose "name" is really an email address
 * counts as no name: the record never prints an email address as a name.
 */
export function recordName(name: unknown): string | null {
  const clean = text(name);
  if (!clean || clean.includes("@")) return null;
  return clean;
}

/**
 * A calendar day in words, in the reader's language: "March 9, 2026" in
 * English, "9 de marzo de 2026" in Spanish. The day is formatted as itself
 * (no time zone shift): the zone was already applied when the day was chosen.
 */
export function formatDay(dayKey: string, locale: string, style: "long" | "medium" = "long"): string {
  if (!isDayKey(dayKey)) return "";
  const { y, monthIndex, d } = partsOf(dayKey);
  return new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
    dateStyle: style,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, monthIndex, d)));
}
