/**
 * Spanish words for a record, custody, court or supervision (Spanish first).
 *
 * The record gates (staff t.ROY's withholding, the resume record-line guard,
 * the justice filter, the facility hint, the record choice, page fit) used to
 * read English only, so a Spanish sentence about a record went through
 * unseen. One list here, read by all of them, so a new word is added once.
 *
 * Every alternative starts and ends on a plain ASCII letter, so \b is safe
 * (JavaScript's \b treats an accented letter as a non-letter). Accents are
 * matched with explicit classes, and the unaccented spelling matches too.
 * Over-matching is safe where a gate only asks or withholds a sentence, but the resume
 * record-line guard DELETES a line, so ambiguous words stay out: "detenida" (stopped),
 * "presa" (a dam) and "medio camino" (halfway) are not here on their own.
 */

/**
 * "presidio" is a Spanish word for a prison and also the name of English companies (Presidio Inc., the Presidio Trust,
 * Presidio Bank). These lists are read on English text too, so "presidio" does NOT count only when it is followed by a
 * company word (Inc, LLC, Corp, Corporation, Trust, Bank) AND no Spanish word sits on the same line:
 * "Help Desk Technician | Presidio Inc., 2021 - 2024" is a job. Everything else still counts, including bare or unclear
 * uses ("Cocinero | Presidio | 2019 - 2021", "the presidio federal", "Presidio Estatal", "presidio capital"): a wrongly
 * held line is shown to the person, who can keep it; a custody place printed on a page is seen by no one in time.
 */
const ES_PRESIDIO_CONTEXT = String.raw`un|una|mi|mis|que|fui|estuve|estuvo|estuvimos|donde|a[nñ]os?|meses|por|para|en\s+(?:el|la|un|una)`;
// Same line only ([ \t], never \s): "presidio" at a line end followed by "Bank teller" on the next line still counts (review X4).
const EN_PRESIDIO_COMPANY = String.raw`,?[ \t]+(?:inc|llc|corp|corporation|trust|bank)\b`;
export const ES_PRESIDIO_SOURCE = String.raw`(?:(?<=\b(?:${ES_PRESIDIO_CONTEXT})\b[^\n]*)presidio|presidio(?=[^\n]*\b(?:${ES_PRESIDIO_CONTEXT})\b)|presidio(?!${EN_PRESIDIO_COMPANY}))`;

const recordSource = (presidio: string) => String.raw`c[aá]rcel(?:es)?|prisi[oó]n(?:es)?|presos?|${presidio}|penitenciar[ií][ao]s?|correccional(?:es)?|centros?\s+de\s+(?:detenci[oó]n|reclusi[oó]n|readaptaci[oó]n)|reclusorios?|reclusi[oó]n|reclus[oa]s?|recluid[oa]s?|encarcelad[oa]s?|encarcelamiento|encarcel(?:ar|aron|aba|aban)|libertad\s+(?:condicional|vigilada|supervisada|bajo\s+palabra|bajo\s+fianza)|condenas?|condenad[oa]s?|sentencias?|sentenciad[oa]s?|convict[oa]s?|antecedentes\s+(?:penales|criminales|policiales|judiciales)|delitos?(?:\s+grave)?|arrestad[oa]s?|arrest(?:ar|aron|aban|aba)|condenaron|condenar|sentenciaron|arresto\s+domiciliario|me\s+detuvieron|fui\s+detenid[oa]|detenci[oó]n|(?:tobillera|brazalete|monitoreo)\s+electr[oó]nic[oa]|reinserci[oó]n|reformatorio|casa\s+de\s+(?:transici[oó]n|medio\s+camino)`;
const facilitySource = (presidio: string) => String.raw`c[aá]rcel(?:es)?|prisi[oó]n(?:es)?|${presidio}|penitenciar[ií][ao]s?|correccional(?:es)?|centros?\s+de\s+(?:detenci[oó]n|reclusi[oó]n|readaptaci[oó]n)|reclusorios?|reformatorio|casa\s+de\s+transici[oó]n`;

/** A record, custody, court or supervision word, as a regex alternation (no flags, no \b). */
export const ES_RECORD_SOURCE = recordSource(ES_PRESIDIO_SOURCE);
/**
 * The record list every saved receipt issued before this change was issued under (bare "presidio" always counted).
 * Only the check that reads an older receipt with no choice on it uses this, so a source that check accepted before
 * is still accepted (apps/consumer/lib/forge-recheck.ts).
 */
export const ES_RECORD_SOURCE_BEFORE_PRESIDIO_FIX = recordSource("presidio");

/** A place of confinement, as a regex alternation: for the facility hint and the record choice. */
export const ES_FACILITY_SOURCE = facilitySource(ES_PRESIDIO_SOURCE);

const RECORD_RE = new RegExp(String.raw`\b(?:${ES_RECORD_SOURCE})\b`, "i");
const FACILITY_RE = new RegExp(String.raw`\b(?:${ES_FACILITY_SOURCE})\b`, "i");

/** True when the text carries a Spanish record, custody, court or supervision word. */
export function hasSpanishRecordWords(text: string | null | undefined): boolean {
  return typeof text === "string" && RECORD_RE.test(text);
}

const FACILITY_RE_BEFORE_PRESIDIO_FIX = new RegExp(String.raw`\b(?:${facilitySource("presidio")})\b`, "i");

/**
 * The facility test as it stood before the Presidio fix. Only the check that compares an older saved source's
 * stand-in employer block uses it (apps/consumer/lib/forge-recheck.ts via recordChoiceWords).
 */
export function hasSpanishFacilityWordsBeforePresidioFix(text: string | null | undefined): boolean {
  return typeof text === "string" && FACILITY_RE_BEFORE_PRESIDIO_FIX.test(text);
}

/** True when the text names a Spanish place of confinement. */
export function hasSpanishFacilityWords(text: string | null | undefined): boolean {
  return typeof text === "string" && FACILITY_RE.test(text);
}
