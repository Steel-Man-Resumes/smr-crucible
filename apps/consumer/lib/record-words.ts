/**
 * The one English record-word test for the quiet filters: intake
 * (components/resume/resumeParsers.ts), the employer-facing projection
 * (components/resume/resumeModel.ts), the legacy text import
 * (lib/forge-to-resume.ts) and the tailored-route gate (lib/grounding-verify.ts).
 *
 * Why it exists: those four each carried their own copy of a substring list
 * ("probat", "correct(ion|ional)", "convict", "waupun", "detention" ...). A
 * substring matches the ordinary words built on it, so "probate paralegal",
 * "probationary period", "corrections to the ledger", a school in a prison town
 * and "after-school detention monitor" were all treated as a record and removed
 * without a word to the person. This file matches whole words and named
 * phrases, and nothing else changes: the default still keeps a record off the
 * page.
 *
 * Pure and dependency-free on purpose, so the client model can import it.
 */

// Whole words and named phrases. Each alternative keeps the inflections the old
// substring caught on a true record line ("imprisoned", "jailed", "parolee",
// "convictions", "felonies"), and drops the unrelated words it also caught.
const RECORD_WORD_SOURCE = [
  String.raw`incarcerat\w*`,
  // "prisoners of war" is a veterans' phrase, not a record
  String.raw`(?:im)?prison(?:s|ed|ment)?`,
  String.raw`prisoners?(?!\s+of\s+war)`,
  String.raw`jail(?:s|ed|house)?`,
  String.raw`inmates?`,
  String.raw`parol(?:e|ed|ee|ees)`,
  // "probation", never "probate" or "probationary period"
  String.raw`probation(?:er|ers)?`,
  String.raw`convict(?:s|ed|ion|ions)?`,
  String.raw`felon(?:s|y|ies)?`,
  // a place of confinement or its agency, never "a correction to the report"
  String.raw`correctional`,
  String.raw`house\s+of\s+corrections?`,
  String.raw`(?:department|dept\.?|division|bureau|board|office)\s+of\s+corrections?`,
  String.raw`correction\s+(?:officer|officers|center|centre|facility|institution|department)`,
  // "corrections" as the system ("4 years in corrections", "the corrections
  // kitchen"). Only the plain-work wording passes: "made corrections to the
  // ledger", "corrections before month end".
  String.raw`corrections(?!\s+(?:to|on|of|before|after|for|when|as|and|were|was|are|is|made|needed)\b)`,
  String.raw`penitentiar(?:y|ies)`,
  String.raw`reformator(?:y|ies)`,
  // held somewhere. A school detention and a stormwater detention basin pass.
  String.raw`(?<!school\s)(?<!lunch\s)(?<!water\s)(?<!stormwater\s)detention(?!\s+(?:basin|basins|pond|ponds|tank|tanks|vault|vaults)\b)`,
  String.raw`re-?entry`,
  String.raw`justice[- ](?:involved|impacted)`,
].join("|");

const RECORD_WORD_RE = new RegExp(String.raw`\b(?:${RECORD_WORD_SOURCE})\b`, "i");
// The agency as a proper noun ("Montana Corrections", "State Corrections Enterprises").
// Case matters here: "made corrections to the ledger" is ordinary work.
const CORRECTIONS_NAME_RE = /\b[A-Z][\w.&-]*\s+Corrections\b|\bCorrections\s+(?:Enterprises|Industries)\b/;
// One Wisconsin town's name is also how people there say the prison ("4 years
// in Waupun"). The old list removed every line with the town in it: the high
// school, the hospital, a home address. This keeps the stand-in use only: "in"
// or "at" the bare name, with no place or organization word after it.
const TOWN_AS_FACILITY_RE = /\b(?:in|at)\s+Waupun\b(?!\s*,|\s+[A-Z])/;

// "Release" wording the word list misses ("Since release in November"). It needs
// a time word, so "press release" and "released a new product" pass.
const RELEASE_RE =
  /\b(?:since|upon|after|following|before|awaiting)\s+(?:my|his|her|their|the)?\s*release\b|\breleased\s+(?:in|from|on|during)\b/i;

/** True when the text carries a record word or a named place of confinement. */
export function hasRecordWord(text?: string): boolean {
  return !!text && (RECORD_WORD_RE.test(text) || CORRECTIONS_NAME_RE.test(text) || TOWN_AS_FACILITY_RE.test(text));
}

/** `hasRecordWord`, plus the "since my release" wording. */
export function isRecordSensitive(text?: string): boolean {
  return !!text && (hasRecordWord(text) || RELEASE_RE.test(text));
}

// A profession in the justice field. "Probation Officer", "Reentry Case
// Manager" and "Correctional Officer" name the job a person was hired to do,
// the same reading packages/core/src/pageFitShared.ts already gives a headline.
// Kept short on purpose: titles an inside work assignment also carries (worker,
// clerk, tutor, cook, aide, lead, instructor, librarian) are not on it.
const STAFF_ROLE_RE =
  /\b(?:officer|agent|case\s*manager|case\s*worker|manager|director|coordinator|specialist|counselor|counsellor|attorney|lawyer|paralegal|chaplain|advocate|organizer|administrator|analyst|navigator|social\s+worker|nurse|warden|sergeant|lieutenant|captain|deputy|superintendent|investigator|liaison)\b/i;
// Words that mark the person as the one held, whatever role word follows.
const HELD_PERSON_RE = /\b(?:inmates?|incarcerated|imprisoned|trust(?:ee|y)|parolee|probationer|offender|resident\s+worker|work\s+release)\b/i;

/**
 * True for a job TITLE that names a justice-field profession. The quiet filters
 * keep such a title; they still test the employer and every line under it. So a
 * reentry case manager keeps the job on the page, and a facility name in the
 * employer slot still comes off by default.
 */
export function isJusticeProfessionTitle(title?: string): boolean {
  if (!title) return false;
  const t = title.trim();
  if (!t || t.length > 80) return false;
  return isRecordSensitive(t) && STAFF_ROLE_RE.test(t) && !HELD_PERSON_RE.test(t) && !RELEASE_RE.test(t);
}

/** The title test the quiet filters use: sensitive, and not a profession. */
export function isRecordSensitiveTitle(title?: string): boolean {
  return isRecordSensitive(title) && !isJusticeProfessionTitle(title);
}

// Periods that do not end a sentence. The "delete to the next period" cleaners
// used to stop at these, and at a decimal point, and leave a fragment behind
// ("Partnered with St..") or run on into the next line.
const ABBREVIATION_DOT_RE = /\b(St|Dr|Mr|Mrs|Ms|Jr|Sr|Inc|Co|Corp|Ltd|No|Mt|Ft|Ave|Blvd|Rd|Dept|vs|approx)\.(?=\s|,|$)/g;
const DECIMAL_DOT_RE = /(\d)\.(?=\d)/g;
const DOT_PLACEHOLDER = "․";

/** Swap non-sentence periods for a look-alike so a sentence pattern reads past them. */
export function shieldDots(text: string): string {
  return text.replace(ABBREVIATION_DOT_RE, `$1${DOT_PLACEHOLDER}`).replace(DECIMAL_DOT_RE, `$1${DOT_PLACEHOLDER}`);
}

/** Undo `shieldDots`. */
export function unshieldDots(text: string): string {
  return text.split(DOT_PLACEHOLDER).join(".");
}
