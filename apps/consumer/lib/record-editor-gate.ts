import { withholdRecordLines } from "./record-lines";

/**
 * The job editor and a held-back job (F13 stopgap). The editor's parsers can drop a facility line and move its
 * duties under another job before any record choice is made (a preview run put inside kitchen duties under an
 * outside employer). Until jobs are kept intact through the editor, a résumé with a job that "leave it off the
 * page" (the default) would hold back skips the editor and goes the path that keeps the person's text as given.
 */

/** True when "leave it off the page" would hold back a whole entry (a job), not just a sentence under a kept job. */
export function editorWouldDropRecord(text: string | undefined | null): boolean {
  return withholdRecordLines(text ?? "", false).heldEntries > 0;
}

/** What the résumé step does with this text: open the editor, or continue without it. */
export function editorDecision(text: string | undefined | null): "editor" | "continue" {
  return editorWouldDropRecord(text) ? "continue" : "editor";
}

const EMAIL = /[^\s@|,;:<>()]+@[^\s@|,;:<>()]+\.[a-z]{2,}/gi;
const PHONE = /\(?\+?\d[\d \t().-]{5,}\d/g;
const digits = (v: string) => v.replace(/\D/g, "");

/** True when the text already holds this exact contact value (whole emails and whole phone numbers, not parts). */
function alreadyThere(text: string, value: string): boolean {
  const v = value.trim();
  if (/@/.test(v)) return (text.match(EMAIL) ?? []).some((e) => e.toLowerCase() === v.toLowerCase());
  if (digits(v).length >= 7) return (text.match(PHONE) ?? []).some((p) => digits(p) === digits(v));
  return text.split("\n").some((l) => l.trim().toLowerCase() === v.toLowerCase());
}

/**
 * The person's newly typed contact details, added once as their own line ABOVE the work history, never inside it
 * (a phone number ending in a year, placed under a job header, would read as a new dated entry). Under the person's
 * name only when that name is known and found as its own line; otherwise at the very top. Values already in the
 * text (whole values) are not repeated. The known name counts only as the first line. The rest of the text is unchanged.
 */
export function placeContactBlock(text: string, typed: Array<string | null | undefined>, knownName?: string | null): string {
  const src = text ?? "";
  const values = Array.from(new Set(typed.map((v) => (v ?? "").replace(/\s+/g, " ").trim()).filter(Boolean)))
    .filter((v) => !alreadyThere(src, v));
  if (!values.length) return src;
  const block = values.join(" | ");
  const lines = src.split("\n");
  // Under the name only when the name is the FIRST line of the text: a matching line anywhere else could sit inside
  // a held entry, where a phone ending in a year would start a new entry and release the lines below it.
  const name = (knownName ?? "").trim().toLowerCase();
  const first = lines.findIndex((l) => l.trim());
  // A dated first line is an entry, not a name (a parser can label a held job header as the name): never insert
  // under it, since a phone ending in a year would start a new entry and release that job's lines.
  if (name && first >= 0 && lines[first].trim().toLowerCase() === name && !/\b(?:19|20)\d{2}\b/.test(lines[first])) {
    return [...lines.slice(0, first + 1), block, ...lines.slice(first + 1)].join("\n");
  }
  return src.trim() ? `${block}\n${src}` : block;
}

/**
 * Lanes: the source that continues for a held résumé (Build, Do more and the editor note's Continue all use this).
 * No automatic rewrite: the text goes on as given, with a typed contact (validated as a contact) placed above it.
 */
export function heldLanesSource(text: string, contact: string | null | undefined, validate: (typed: string) => { ok: true; typed: string } | { ok: false; problem: "empty" | "not_contact" | "unchanged" }):
  { ok: true; text: string } | { ok: false; problem: "empty" | "not_contact" | "unchanged" } {
  if (!contact?.trim()) return { ok: true, text };
  const r = validate(contact);
  if (!r.ok) return r;
  return { ok: true, text: placeContactBlock(text, [r.typed]) };
}

/** Session fields that belong to the input a replacement text replaces (cleared in the same write as the text). */
export const REPLACED_INPUT_CLEAR = {
  editorSkippedRun: undefined,
  resumeDoc: undefined,
  forgeOutput: undefined,
  forgeFinish: undefined,
  laneParkedLetter: undefined,
} as const;

/** Did the user build a structured base resume in the Forge (Phase 7)? (Moved from lib/forge-persist.ts, unchanged.) */
export function isStructuredResumeDoc(d: any): boolean {
  return (
    !!d &&
    typeof d === "object" &&
    (d.formatVersion === 2 || d.formatVersion === 3) &&
    typeof d.contact === "object" &&
    Array.isArray(d.experience)
  );
}

/**
 * What the base résumé is built from on import (lib/forge-persist.ts): the structured document the person built in
 * the editor, the text-and-analysis fallback, or nothing. A run that skipped the job editor because "leave it off the
 * page" would hold a job back has no structured document, and the fallback re-parses the raw text and can attach the
 * held job's duties to another employer in the base résumé staff can read. For that run nothing is derived, and an
 * existing base is left exactly as it is. The writer still gets the source; the explicit finish save is unchanged.
 */
export function baseResumeSource(body: Record<string, any>): "doc" | "text" | "none" {
  if (isStructuredResumeDoc(body.resumeDoc)) return "doc";
  if (editorWouldDropRecord(typeof body.resumeText === "string" ? body.resumeText : "")) return "none";
  return body.forgeOutput ? "text" : "none";
}
