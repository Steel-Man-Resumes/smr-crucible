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
// Prefixes people put on a record word, with or without a hyphen, stackable ("ex-", "re", "formerly-").
const P = String.raw`(?:(?:re|un|non|pre|post|ex|de|co|anti|over|under|mis|former|formerly|previously|wrongfully|wrongly|unjustly|fellow)-?)*`;
const RECORD_WORD_SOURCE = [
  // A record word with something in front or behind is still that word
  // (independent review: "reincarcerated", "reparoled", "imprisonments",
  // "reconvicted"). The front is a short list of real prefixes, never "any
  // letters": "joinMaterials" has "inmate" inside it and is a CAD function.
  // The back is open only where no ordinary word continues the stem; "paroles"
  // is French for song lyrics, and "parol" alone is contract law.
  String.raw`${P}incarcerat\w*`,
  String.raw`${P}imprison\w*`,
  String.raw`${P}parol(?:e|ed|ee|ees|ing)`,
  // The English plural ("both of my paroles were revoked"), told from the French
  // word for lyrics by the words around it.
  String.raw`(?:my|his|her|their|our|both|two|three|several|multiple|prior|previous|earlier)\s+(?:of\s+(?:my|his|her|their)\s+)?paroles`,
  String.raw`paroles\s+(?:were|was|had|have|got|ended|revoked)`,
  String.raw`${P}convict\w*`,
  String.raw`${P}inmates?`,
  String.raw`${P}penitentiar\w*`,
  String.raw`${P}reformator\w*`,
  // whole word only: "lifelong" has the letters in it
  String.raw`(?:ex-?|non-?)?felon(?:s|y|ies|ious)?`,
  // "prisoners of war" is a veterans' phrase, not a record
  String.raw`(?:re-?)?prison(?:s|ed|ing)?`,
  String.raw`prisoners?(?!\s+of\s+war)`,
  String.raw`(?:re-?)?jail(?:s|ed|ing|houses?)?`,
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

/** `hasRecordWord`, plus the "since my release" wording and time served "for" an offense or an unknown. */
export function isRecordSensitive(text?: string): boolean {
  return !!text && (hasRecordWord(text) || RELEASE_RE.test(text) || servedFor(text) !== null);
}

// A profession in the justice field. "Probation Officer", "Reentry Case
// Manager" and "Correctional Officer" name the job a person was hired to do,
// the same reading packages/core/src/pageFitShared.ts already gives a headline.
// Kept short on purpose: titles an inside work assignment also carries (worker,
// clerk, tutor, cook, aide, lead, instructor, librarian) are not on it.
const STAFF_ROLE_RE =
  /\b(?:officer|agent|case\s*manager|case\s*worker|manager|director|coordinator|specialist|counselor|counsellor|attorney|lawyer|paralegal|chaplain|advocate|organizer|administrator|analyst|navigator|social\s+worker|nurse|warden|sergeant|lieutenant|captain|deputy|superintendent|investigator|liaison)\b/i;
// Words that mark the person as the one held, whatever role word follows.
const HELD_PERSON_RE = /\b(?:inmates?|\w*incarcerated|(?:re-?)?(?:imprisoned|jailed|convicted)|paroled|detained|detainees?|prisoners?|convicts?|felons?|trusty|trustee(?!\s+(?:for|of|on|to)\s+(?:(?:a|an|the|our|my|their|its)\s+)?(?:[\w&'’-]+\s+){0,4}(?:fund|funds|board|trust|estate|estates|plan|foundation|endowment|pension|union|church|library|village|township|school|college|university|association|bankruptcy)\b)|parolees?|probationers?|offender|resident\s+worker|work\s+release)\b/i;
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

// Lines that show the person was the one held, in an entry whose title reads
// like a staff job ("Jail Housing Unit Peer Liaison" with "Elected by fellow
// inmates to represent our housing unit"). Title words alone cannot tell that
// apart from a paid post; the lines under it can.
// "Serving" and "held" say custody only with what follows: "serving a
// sentence", "held in the county jail". Alone they are ordinary work words
// ("I was serving as shift supervisor", "I was held accountable for ...").
// A length of time is custody only with custody after it: the clause ends
// there ("I was serving 18 months."), a place of custody follows ("in the
// county jail"), or a sentence or charge does. "Serving 18 months with the
// county outreach team" and "2 years in the jail's intake unit" are postings.
const CLAUSE_END = String.raw`(?=\s*(?:[,.;:)]|$)|\s+(?:for|when|before|after|and|until|where)\b)`;
const CUSTODY_PLACE = String.raw`(?:custody|(?:[\w.'-]+\s+){0,4}(?:prison|jail|penitentiary|detention|correctional|custody)(?:\s+(?:cent(?:er|re)|facility|institution|complex|camp))?)(?![\w'’-])${CLAUSE_END}`;
const AFTER_DURATION = String.raw`(?:(?=\s*(?:[,.;:)]|$))|\s+(?:in|at|inside)\s+${CUSTODY_PLACE}|\s+inside(?=\s*(?:[,.;:)]|$))|\s+(?:behind\s+bars|locked\s+up)\b|\s+(?:of|on)\s+(?:a|an|my|the)\s+(?:[\w-]+\s+){0,3}(?:sentence|bid|prison\s+term|jail\s+term)\b)`;
const SERVING_TIME = String.raw`serving\s+(?:time(?![\w-])|(?:out\s+)?(?:a|an|my|the)\s+(?:[\w-]+\s+){0,3}(?:sentence|bid(?!\s+(?:package|process|request|proposal|opening))|prison\s+term|jail\s+term)\b|(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen|twenty|thirty)\s+(?:years?|months?|weeks?|days?)\b${AFTER_DURATION}|(?:a\s+)?life\b(?!\s*(?:long|time)))`;
const HELD_IN = String.raw`held\s+(?:in|at)\s+(?:custody\b|(?:[\w.'-]+\s+){0,4}(?:prison|jail|penitentiary|detention|correctional|custody)\b)`;
const INSIDE_CONTEXT_RE = new RegExp(
  [
    String.raw`\b(?:fellow|other)\s+(?:inmates?|prisoners?|detainees?|offenders?)\b`,
    String.raw`\bas\s+an?\s+(?:inmate|prisoner|detainee|trusty|trustee(?!\s+(?:for|of|on|to)\s+(?:(?:a|an|the|our|my|their|its)\s+)?(?:[\w&'’-]+\s+){0,4}(?:fund|funds|board|trust|estate|estates|plan|foundation|endowment|pension|union|church|library|village|township|school|college|university|association|bankruptcy)\b)|resident\s+worker)\b`,
    // a direct statement: "I was an inmate there", "I was incarcerated", "I am on parole"
    String.raw`\bI\s+(?:was|am|had\s+been|have\s+been)\s+(?:an?\s+|still\s+|then\s+)?(?:inmate|prisoner|detainee|\w*incarcerated|imprisoned|jailed|detained\b|${HELD_IN}|locked\s+up|in\s+(?:custody|prison|jail)|${SERVING_TIME}|on\s+(?:parole|probation|work\s+release))`,
    String.raw`\bwhile\s+(?:i\s+was\s+)?(?:\w*incarcerated\b|imprisoned\b|jailed\b|locked\s+up\b|inside(?=\s*(?:[,.;:)]|$))|${SERVING_TIME}|${HELD_IN}|detained\b|in\s+custody\b)`,
    // possessives that only a held person uses. "Our unit" and "my case manager"
    // are not on it: a probation officer's unit handles referrals too.
    String.raw`\b(?:my|our)\s+(?:sentence|housing\s+unit|dorm|tier|pod|cell\s*block|cell|release\s+date|parole|probation|incarceration)\b`,
    String.raw`\bduring\s+my\s+(?:incarceration|sentence|time\s+(?:inside|served|there))\b`,
    String.raw`\b(?:inmate|prison|jail)\s+(?:job|work\s+(?:detail|assignment|crew)|wage|pay)\b`,
  ].join("|"),
  "i"
);

// "Serving 3 years for burglary": what follows "for" is an offense, an
// employer, or something this file cannot tell. The phrase is read the way
// English builds it: it runs to the first preposition or joining word, and
// its LAST word is the thing itself. "contempt of court" is contempt; "DUI
// prevention outreach" is outreach; "drug court" is a court; "armed robbery"
// is robbery. A word that merely sits nearby decides nothing.
//   offense  - the thing is a named offense or a charge. The person was held:
//              the title goes.
//   posting  - the thing is an employer, a kind of work or the people served,
//              or a proper name. Nothing happens.
//   unknown  - anything else ("for hospice", "for XYZ"). Not proof of custody,
//              so the job and its title stay; the one line is held back like
//              any other record line, because it may name an offense.
const SERVED_NUM = String.raw`(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen|twenty|thirty|several|a\s+few|a|an)`;
const SERVED_UNIT = String.raw`(?:years?|months?|weeks?|days?)(?:\s+and\s+a\s+half)?`;
const SERVED_WORD = String.raw`(?:(?:[A-Z]\.){2,}|[A-Za-z][\w'’&-]*)`; // a word, or initials like U.S.
const SERVED_FOR_RE = new RegExp(
  String.raw`\b(?:serving|served|serve)\s+${SERVED_NUM}(?:\s+and\s+a\s+half)?\s+${SERVED_UNIT}\s+for\s+(${SERVED_WORD}(?:\s+${SERVED_WORD}){0,5})`,
  "gi"
);
// Where the phrase ends.
const SERVED_FOR_STOP = new Set(
  ("of with in at on to by from under against over during through into onto upon near within inside outside around across toward towards behind beyond between among about above below off out up down past since till than like per via without plus versus vs regarding involving " +
    "but what when while before after until as then that which who because so where if though although i he she we they it you").split(" ")
);
// Employers, kinds of work and the people served.
const SERVED_FOR_WORK = new Set(
  ("county city state district region country nation community public " +
    "court courts probation parole corrections reentry clients youth veterans people families residents " +
    "students patients customers members participants staff officers " +
    "program programs team teams unit units office offices services service department departments agency agencies division " +
    "force clinic council board committee enforcement administration bureau authority commission center " +
    "outreach prevention education initiative project coalition " +
    "company firm organization nonprofit non-profit hospital school church ministry shelter union army navy military " +
    "defender defenders victims survivors children seniors tenants workers employees").split(" ")
);
// Only words that name a crime and nothing else, in the singular ("code violations",
// "property crimes" and "billing charges" are also somebody's job). "Checks", "distribution",
// "narcotics" and "driving" are also ordinary work, so they are not here: a
// sentence that ends on one of them is "unknown" and costs a line, not a job.
const SERVED_FOR_OFFENSE = new Set(
  ("burglary robbery theft larceny shoplifting assault battery possession trafficking " +
    "fraud forgery embezzlement extortion bribery racketeering perjury conspiracy manslaughter murder homicide arson kidnapping " +
    "stalking vandalism trespassing contempt arrest dui dwi owi oui dwai " +
    "charge conviction offense felony misdemeanor violation crime").split(" ")
);
// "defrauding the state", "robbing a church": an -ing word makes what follows
// the victim, not an employer. Such a phrase is never read as a posting.
const SERVED_FOR_DOING_RE = /^[a-z]{2,}ing$/i;
type ServedFor = "offense" | "unknown" | null;
function servedFor(line: string): ServedFor {
  let verdict: ServedFor = null;
  for (const m of line.matchAll(SERVED_FOR_RE)) {
    const words = m[1].split(/\s+/);
    if (SERVED_FOR_STOP.has(words[0].toLowerCase())) continue; // not a thing at all ("for as long as ...")
    const end = words.findIndex((w, i) => i > 0 && SERVED_FOR_STOP.has(w.toLowerCase()));
    const phrase = end === -1 ? words : words.slice(0, end);
    while (phrase.length > 1 && /^(?:and|or)$/i.test(phrase[phrase.length - 1])) phrase.pop();
    // The whole phrase has one last word. "the fraud and abuse prevention team" is a team;
    // "robbery and assault" is assault.
    const head = phrase[phrase.length - 1];
    const before = phrase.slice(0, -1);
    // An -ing word before the last word turns it into what was acted on, either way:
    // "defrauding the state" is no employer, "the team investigating fraud" is no offense.
    const doing = before.some((w) => SERVED_FOR_DOING_RE.test(w));
    if (!doing && SERVED_FOR_OFFENSE.has(head.toLowerCase())) return "offense";
    const names = phrase.some((w) => SERVED_FOR_OFFENSE.has(w.toLowerCase()));
    if (!doing && SERVED_FOR_WORK.has(head.toLowerCase())) continue; // a posting: "the fraud and abuse prevention team"
    if (!doing && !names && /^[A-Z][a-z]/.test(head)) continue; // a proper name with no crime word in it ("Grand Theft Auto" has one)
    verdict = "unknown";
  }
  return verdict;
}

/** True when the lines of one entry show the person was held there. */
export function hasInsideContext(lines?: ReadonlyArray<string | undefined | null>): boolean {
  return !!lines && lines.some((l) => typeof l === "string" && (INSIDE_CONTEXT_RE.test(l) || servedFor(l) === "offense"));
}

/**
 * The title test for a whole entry: a profession title stays only when nothing
 * else in the entry (its employer line, the lines under it) shows the person
 * was the one held. Callers pass the entry's raw lines, before any filtering.
 */
export function isRecordSensitiveTitleIn(title: string | undefined, entryLines: ReadonlyArray<string | undefined | null>): boolean {
  return isRecordSensitiveTitle(title) || (isRecordSensitive(title) && hasInsideContext(entryLines));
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
