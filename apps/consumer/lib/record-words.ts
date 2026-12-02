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
  // These stems have no ordinary-work word built on them, so any word that
  // contains one counts, whatever is in front or behind (independent review,
  // rounds 1 and 2: "reincarcerated", "reparoled", "imprisonments",
  // "reconvicted"). "Parol" alone is contract law ("parol evidence").
  String.raw`[\w-]*incarcerat\w*`,
  String.raw`[\w-]*imprison\w*`,
  String.raw`[\w-]*parol(?:e|ing)\w*`,
  String.raw`[\w-]*convict\w*`,
  // whole word only: "lifelong" has the letters in it
  String.raw`(?:ex-?|non-?)?felon(?:s|y|ies|ious)?`,
  String.raw`[\w-]*inmate\w*`,
  String.raw`[\w-]*penitentiar\w*`,
  String.raw`[\w-]*reformator\w*`,
  // "prisoners of war" is a veterans' phrase, not a record
  String.raw`(?:re-?)?prison(?:s|ed|ing)?`,
  String.raw`prisoners?(?!\s+of\s+war)`,
  String.raw`(?:re-?)?jail(?:s|ed|ing|house)?`,
  // "probation", never "probate". "Probationary" is a record word unless it is
  // the workplace kind ("probationary period", "probationary firefighter").
  String.raw`probation(?:er|ers)?`,
  String.raw`probationary(?!\s+(?:period|periods|employee|employees|employment|firefighter|firefighters|hire|hires|status|review|reviews|member|members|teacher|teachers|nurse|officer|officers|license|training|phase)\b)`,
  String.raw`probationary\s+(?:period|term|status)\s+(?:imposed|ordered|set|required)\b`,
  // a place of confinement or its agency, never "a correction to the report"
  String.raw`correctional`,
  String.raw`house\s+of\s+corrections?`,
  String.raw`(?:department|dept\.?|division|bureau|board|office)\s+of\s+corrections?`,
  String.raw`correction\s+(?:officer|officers|center|centre|facility|institution|department)`,
  // "corrections" as the system ("4 years in corrections", "the corrections
  // kitchen"). Only the plain-work wording passes: "made corrections to the
  // ledger", "corrections before month end".
  String.raw`corrections(?!\s+(?:to|on|of|before|after|for|when|as|and|were|was|are|is|made|needed)\b)`,
  // "served 4 years in correction", never "trained in correction of errors"
  String.raw`in\s+correction(?!\s+of\b)`,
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
const HELD_PERSON_RE = /\b(?:inmates?|\w*incarcerated|(?:re-?)?(?:imprisoned|jailed|convicted)|paroled|detained|detainees?|prisoners?|convicts?|felons?|trust(?:ee|y)|parolees?|probationers?|offender|resident\s+worker|work\s+release)\b/i;
// A title that tells a story is not a bare job title: "Kitchen Manager (while
// jailed)", "Peer Coordinator while serving my prison term". Any of these and
// the profession reading is off. Parentheses and Spanish record words too.
const TITLE_DISCLOSURE_RE =
  /\b(?:while|whilst|during|when|until|since|after|before|as\s+an?|my|i|me|was|were|am|serv(?:e|ed|ing)|sentenc\w*|term|time|held|custody|locked|inside|released?|estuve|estaba|fui|preso|presa|c[a\u00e1]rcel|prisi[o\u00f3]n|encarcelad\w*|reclus\w*|condenad\w*)\b|[()\[\]]/i;

const TITLE_WORDS = new Set(
  (
    // role words (STAFF_ROLE_RE, one word at a time)
    "officer agent case manager worker director coordinator specialist counselor counsellor attorney lawyer paralegal chaplain advocate organizer administrator analyst navigator social nurse warden sergeant lieutenant captain deputy superintendent investigator liaison " +
    // the justice field
    "probation parole correctional corrections correction reentry re entry jail prison detention juvenile pretrial pre trial felony justice involved impacted court courts legal defender public " +
    // rank, unit and joining words
    "senior lead chief assistant associate supervisor supervising youth adult community field unit program programs services service peer support education ministry employment workforce housing development clinic of for and the i ii iii"
  ).split(" ")
);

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
  if (!isRecordSensitive(t) || !STAFF_ROLE_RE.test(t) || HELD_PERSON_RE.test(t) || RELEASE_RE.test(t) || TITLE_DISCLOSURE_RE.test(t)) return false;
  // The WHOLE title has to read as an occupation (independent review, round 2:
  // "Peer Coordinator, prison work detail", "Kitchen Manager on parole"). Every
  // word must be a role word, a justice-field word or a plain rank or unit
  // word. Anything else ("kitchen", "work detail", "on", "yard") and it is not.
  const words = t.toLowerCase().replace(/[^a-z\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
  return words.length > 0 && words.every((w) => TITLE_WORDS.has(w));
}

/** The title test the quiet filters use: sensitive, and not a profession. */
export function isRecordSensitiveTitle(title?: string): boolean {
  return isRecordSensitive(title) && !isJusticeProfessionTitle(title);
}

// Periods that do not end a sentence. The "delete to the next period" cleaners
// used to stop at these, and at a decimal point, and leave a fragment behind
// ("Partnered with St..") or run on into the next line.
// Two kinds. One always has a name after it ("St. Luke's", "Dr. Ortiz"). The
// other closes a name and can also close a sentence ("I worked at Acme Inc. I
// was ..."): its period is shielded only when the sentence plainly goes on.
const LEADING_ABBREVIATION_DOT_RE = /\b(St|Dr|Mr|Mrs|Ms|No|Mt|Ft|Dept|vs|approx)\.(?=\s|,|$)/g;
const TRAILING_ABBREVIATION_DOT_RE = /\b(Jr|Sr|Inc|Co|Corp|Ltd|Ave|Blvd|Rd)\.(?=,|[^\S\n]+[a-z0-9(&-])/g;
const DECIMAL_DOT_RE = /(\d)\.(?=\d)/g;
const DOT_PLACEHOLDER = "․";

/** Swap non-sentence periods for a look-alike so a sentence pattern reads past them. */
export function shieldDots(text: string): string {
  return text
    .replace(LEADING_ABBREVIATION_DOT_RE, `$1${DOT_PLACEHOLDER}`)
    .replace(TRAILING_ABBREVIATION_DOT_RE, `$1${DOT_PLACEHOLDER}`)
    .replace(DECIMAL_DOT_RE, `$1${DOT_PLACEHOLDER}`);
}

/** Undo `shieldDots`. */
export function unshieldDots(text: string): string {
  return text.split(DOT_PLACEHOLDER).join(".");
}
