/**
 * "Check it again": ONE server path that re-checks a version for real and
 * signs a fresh writer's receipt (Phase 5 R1, review r3 M-1). Server only.
 *
 * Two inputs, one rule:
 *   { kind: "finish", documents, source, answers?, runId }
 *       The finish page's current documents (signed in or out). Used when a
 *       finished page's receipt is missing or no longer accepted (a finish
 *       from before receipts, a rotated key past its grace, a run cookie that
 *       is gone).
 *   { kind: "artifact", artifactId }
 *       Signed in only: one of the person's own resumes (ownership checked by
 *       reading it AS them). For R2's "Check and finish" on Tailor outputs,
 *       older Refinery resumes and pre-finish builder output. The text is read
 *       ON THE SERVER: the stored resume, as an export would print it
 *       (lib/revision-current.ts), its letter from the newest revision.
 *
 * Both run the second check for real (verifyGrounding, the same verifier as
 * generate-docs) on those documents, against the person's own words (their
 * source and the answers they gave), measure every flag against the documents
 * as they are (nothing is rewritten, every answer stays), and sign a fresh
 * wr2 receipt bound as usual: account (or run cookie), run, the server-worked
 * source, nonce, time. Signed in, the nonce is recorded as the run's newest.
 *
 * NEVER TRUSTED FROM A REQUEST: written documents, grounding, or a receipt.
 * Whatever a request sends under those names is ignored.
 *
 * SIGNED IN, THE FINISH PATH USES WHAT THE SERVER HOLDS (review N2): the
 * person's own words are the server-held source (their stored upload and
 * answers, as /api/revisions uses), never the request's; the receipt's
 * "written" documents are the server-held documents of that run (the newest
 * verified version saved for it) where they exist, else the documents that
 * were checked. An "artifact:" run is refused here. Signed out there is no
 * server copy: the receipt is marked "check" and only ever serves that
 * browser's own signed-out files; it is never imported into an account.
 *
 * The artifact path also saves the checked version as the artifact's new
 * revision (status from the gate, as always), so a second check that BLOCKs
 * keeps it a draft with that line as its card.
 *
 * The verifier and the store are passed in, so tests never reach a model or a
 * database.
 */

import { keepSourceRecordLines, recordChoiceFrom, recordChoiceWords, type RecordChoice } from "./record-choice";
import { withholdRecordLines } from "./record-lines";
import { NO_PERSON_EVIDENCE } from "./person-evidence-shape";
import { buildTrustedSource } from "./grounding-verify";
import type { verifyGrounding as VerifyFn } from "./grounding-verify";
import { accountFlags } from "./grounding-accounting";
import { credentialStatuses, findOverstatedCredentialLines, findOverstatedCredentials } from "./credential-truth";
import { plainPunctuationText } from "./legal-sanitize";
import { MAX_RENDER_CHARS } from "./resume-render";
import { readReceipt, sourceHash, writerReceipt, writerSourceFrom, type WriterSource } from "./writer-receipt";
import { computeRevision, editInput, inputFromRevision, revisionRecord, withPersonEvidence, type RevisionEvidence } from "./revision-status";
import { artifactText, baseRevisionFor, textFromBase } from "./revision-current";
import { pickForgeArtifact, type RevisionStore, type SavedRevisionSummary } from "./revision-save";
import { revisionKind, rewordingAFor, withRewording, writerOriginOf, type SourceKind } from "./source-kind";
import type { ArtifactRevision } from "@crucible/core/src/artifactRevision";

export interface RecheckDeps {
  verify: typeof VerifyFn;
  /** Signed in: keep the newest nonce for the run (packages/core recordWriterReceipt). */
  record?: (userId: string, runId: string, nonce: string, issuedAtMs: number) => Promise<void>;
  /** A fresh random nonce and run-cookie value (tests pass fixed ones). */
  random: () => string;
  now?: () => number;
  /** The artifact path's reads and its revision save (lib/revision-save.ts coreStore). */
  store?: RevisionStore;
}

/** What a check returns. The artifact path also returns the revision it saved. */
export type RecheckResult =
  | {
      ok: true;
      grounding: Record<string, unknown>;
      receipt: string;
      /** The documents that were checked: the receipt's "written". */
      written: { resume: string; letter: string };
      /** Signed out: the new run cookie the route sets (HttpOnly). */
      runCookie: string | null;
      revision?: SavedRevisionSummary;
      /**
       * Signed in, the finish path: the server-held own words the receipt is
       * bound to (Phase 6 S1 round 2), so the page checks against exactly
       * those. The person's own words, to the person only.
       */
      evidence?: WriterSource;
    }
  | { ok: false; status: number; error: string };

const isDoc = (v: unknown): v is { resume: string; letter: string } =>
  !!v && typeof v === "object" && typeof (v as { resume?: unknown }).resume === "string" && typeof (v as { letter?: unknown }).letter === "string";

/** Run the second check on documents, nothing rewritten. */
async function runCheck(
  docs: { resume: string; letter: string },
  own: { resumeText?: string; goalNarrative?: string; goals?: string[]; credentialsNote?: string; extra: string[] },
  verify: typeof VerifyFn,
  /**
   * Integration M1 (CC ruling): on exactly when the run's signed rewording A marker will be true
   * (rewordingAFor(kind)), so a writer draft's supervision line stays the one-tap card after a recheck.
   * Strict runs (no marker) never set it aside (L4).
   */
  askSupervision = false
): Promise<Record<string, unknown>> {
  const groundingSource = buildTrustedSource({
    resumeText: own.resumeText,
    userText: [own.goalNarrative, (own.goals ?? []).join(", ") || undefined, own.credentialsNote?.slice(0, 1000), ...own.extra],
  });
  const [rc, cc] = await Promise.all([
    verify({ sourceText: groundingSource, output: docs.resume, kind: "resume", askSupervision }),
    verify({ sourceText: groundingSource, output: docs.letter, kind: "cover_letter", askSupervision }),
  ]);
  const accounting = accountFlags([
    { doc: "resume", flags: rc.flags, original: docs.resume, final: docs.resume },
    { doc: "cover_letter", flags: cc.flags, original: docs.letter, final: docs.letter },
  ]);
  const statuses = credentialStatuses(groundingSource);
  const clean = (claim: string) => plainPunctuationText(claim).text.slice(0, 200);
  const known = new Set(accounting.outcomes.map((o) => `${o.doc}|${o.claim.toLowerCase()}`));
  const credentialChecks = [
    ...findOverstatedCredentialLines(docs.resume, statuses).map((claim) => ({ claim, doc: "resume" as const })),
    ...findOverstatedCredentials(docs.letter, statuses, { firstPerson: true }).map((claim) => ({ claim, doc: "cover_letter" as const })),
  ];
  const outcomes = [
    ...accounting.outcomes,
    ...credentialChecks
      .filter((c) => !known.has(`${c.doc}|${clean(c.claim).toLowerCase()}`))
      .map((c) => ({ claim: clean(c.claim), doc: c.doc, status: "credential" as const })),
  ];
  return {
    hasFabrication: rc.hasFabrication || cc.hasFabrication,
    applied: false,
    removed: 0,
    residual: outcomes.filter((o) => o.status === "still_there" || o.status === "changed" || o.status === "also_in").length,
    flags: [...rc.flags, ...cc.flags],
    outcomes,
    verifierRan: rc.verifierRan && cc.verifierRan,
    verifierRanByDoc: { resume: rc.verifierRan, cover_letter: cc.verifierRan },
    hasFabricationByDoc: { resume: rc.hasFabrication, cover_letter: cc.hasFabrication },
    unnamedByDoc: {
      resume: rc.hasFabrication && !rc.flags.some((f) => f.claim.trim()),
      cover_letter: cc.hasFabrication && !cc.flags.some((f) => f.claim.trim()),
    },
    changed: accounting.changed,
    unmatched: accounting.unmatched,
    rechecked: true,
  };
}

function sign(
  written: { resume: string; letter: string },
  grounding: Record<string, unknown>,
  userId: string | null,
  runId: string,
  source: WriterSource,
  deps: RecheckDeps,
  kind?: "check",
  choice?: RecordChoice
): { receipt: string; nonce: string; now: number; runCookie: string | null } {
  const nonce = deps.random();
  const now = (deps.now ?? Date.now)();
  const runCookie = userId ? null : deps.random();
  const receipt = writerReceipt(written, grounding, { userId, runId, source, nonce, now, ...(runCookie ? { cookie: runCookie } : {}), ...(kind ? { kind } : {}), ...(choice ? { choice } : {}) });
  return { receipt, nonce, now, runCookie };
}

/** The writer's documents the server holds for a run: the newest verified version saved for it. */
async function heldRevisionFor(userId: string, runId: string, store: RevisionStore): Promise<ArtifactRevision | null> {
  const forge = pickForgeArtifact(await store.listResumeArtifacts(userId));
  if (!forge) return null;
  const rev = await store.getLatestRevision(userId, forge.id);
  const ev = (rev?.evidence ?? null) as Partial<RevisionEvidence> | null;
  // The row's run label alone is not proof (independent review X8, X11): a save
  // that matched a known version keeps that version's receipt under the
  // request's label. The receipt itself must name the run before this row
  // supplies the run's documents, its kind or its assisted mark.
  if (!rev || !ev || ev.writerVerified !== true || ev.runId !== runId || !ev.written) return null;
  if (readReceipt(ev.writerReceipt)?.run !== runId) return null;
  return rev;
}

const hasSource = (s: Pick<WriterSource, "ownWords" | "ownResumeText"> | null | undefined): boolean =>
  !!s && (!!String(s.ownWords ?? "").trim() || !!String(s.ownResumeText ?? "").trim());
const hasResume = (s: Pick<WriterSource, "ownResumeText"> | null | undefined): boolean => !!s && !!String(s.ownResumeText ?? "").trim();

/**
 * A saved version's receipt names this run. The row's own run label is not
 * enough (independent review X8): a save that matched an already known version
 * keeps that version's receipt and words and writes the request's run label.
 */
function receiptRunIs(ev: Partial<RevisionEvidence> | null, runId: string): boolean {
  return !!ev && ev.runId === runId && readReceipt(ev.writerReceipt)?.run === runId;
}

/**
 * The person's own words a saved version carries, when the server can stand
 * behind them for THIS run and THIS record choice: verified, labelled with the
 * run, its receipt signed for the run and over exactly these words, and saved
 * under the choice in force now. Used as stored: nothing is filtered again, so
 * it is the source a fresh check under that choice signed. A version saved
 * under another choice is not used (its words were built for that choice).
 */
function boundSource(rev: ArtifactRevision, runId: string, choice: RecordChoice): WriterSource | null {
  const ev = (rev.evidence ?? null) as Partial<RevisionEvidence> | null;
  if (!ev || ev.writerVerified !== true || !ev.written || !receiptRunIs(ev, runId)) return null;
  if (recordChoiceFrom(ev.recordChoice, ev.keepInsideLines) !== choice) return null;
  const found: WriterSource = {
    ownWords: typeof ev.ownWords === "string" ? ev.ownWords : "",
    ownResumeText: typeof ev.ownResumeText === "string" ? ev.ownResumeText : "",
    credentialsAnswer: typeof ev.credentialsAnswer === "string" ? ev.credentialsAnswer : "",
    credentialRows: Array.isArray(ev.credentialRows) ? ev.credentialRows : [],
  };
  if (!hasSource(found) || readReceipt(ev.writerReceipt)?.src !== sourceHash(found)) return null;
  // The choice label on a row is written from the page and is not covered by
  // the receipt (independent review X11). So the words themselves must agree
  // with the choice in force now: holding back record lines under this choice
  // must take nothing more out of them. Words built under a looser choice and
  // labelled with a stricter one fail here.
  const resume = found.ownResumeText.trim();
  // Third round (independent review X15): a resume built while record lines
  // were held back, then labelled "facility" or "state", keeps nothing that
  // gives it away: the lines are simply gone. New receipts name the choice
  // they were issued under, and that must be this one. An older receipt names
  // none; under a choice that keeps record lines it is trusted only when the
  // resume still holds a record line, which a held-back resume cannot.
  const issuedUnder = readReceipt(ev.writerReceipt)?.rc;
  if (issuedUnder) {
    if (issuedUnder !== choice) return null;
  } else if (choice !== "off" && withholdRecordLines(found.ownResumeText, false, { beforePresidioFix: true }).kept.trim() === resume) {
    // An older receipt was issued under the record list as it stood then, so it is read with that list (review X3:
    // reading it with today's narrower "presidio" rule dropped a source this check used to accept).
    return null;
  }
  if (withholdRecordLines(found.ownResumeText, keepSourceRecordLines(choice)).kept.trim() !== resume) return null;
  // Second round on the same point: "state" and "facility" both keep the whole
  // resume, and only "state" adds the stand-in employer ("State of Illinois")
  // to the person's words. So the words must open the way a fresh source under
  // this choice opens (lib/finish-gate.ts ownWordsFor): the resume, then this
  // choice's stand-in block or none. A state-built source under a facility
  // check, or the reverse, fails here.
  if (resume) {
    const words = found.ownWords.trim();
    const opens = (head: string) => words === head || words.startsWith(`${head}\n\n`);
    if (!opens(resume)) return null;
    // The stand-in check, once per facility list: today's, and the one older sources were built with (review X4, X5).
    // Under one list the rule is the one it always was: no block means no constraint; otherwise the words open with the
    // block exactly when the choice is "state". A source passes under "state" when it passes under either list (it was
    // built under one of them), and under any other choice only when it passes under both (no state block of either
    // day may hide under "facility" or "off"). When the two lists agree this is the single check it always was.
    const blocks = [
      recordChoiceWords(found.ownResumeText, "state").trim(),
      recordChoiceWords(found.ownResumeText, "state", { beforePresidioFix: true }).trim(),
    ];
    const passesUnder = (block: string) => !block || opens(`${resume}\n\n${block}`) === (choice === "state");
    if (choice === "state" ? !blocks.some(passesUnder) : !blocks.every(passesUnder)) return null;
  }
  return found;
}

/**
 * The run's own words when the account's stored profile has none: the newest
 * saved version that passes `boundSource`. The newest version is read first;
 * the history is only read when that one does not qualify. `failed` means the
 * history could not be read: the caller must not sign anything then.
 */
async function sourceFromRun(userId: string, runId: string, store: RevisionStore, choice: RecordChoice): Promise<{ source: WriterSource | null; failed: boolean }> {
  const forge = pickForgeArtifact(await store.listResumeArtifacts(userId));
  if (!forge) return { source: null, failed: false };
  const latest = await store.getLatestRevision(userId, forge.id);
  if (!latest) {
    // "No version" and "the version table could not be read" look the same
    // from here (the core reader answers null for both). Ask which it is.
    if (store.historyReadable && !(await store.historyReadable(userId).catch(() => false))) return { source: null, failed: true };
    return { source: null, failed: false };
  }
  const fromLatest = boundSource(latest, runId, choice);
  // Under "off" every qualifying version carries the same held-back resume, so
  // the newest one with a resume is the answer and the history is not read.
  if ((choice === "off" && hasResume(fromLatest)) || !store.listRevisions) return { source: fromLatest, failed: false };
  let all: ArtifactRevision[];
  try {
    all = await store.listRevisions(userId, forge.id);
  } catch {
    return { source: null, failed: true };
  }
  // A version that carries the resume is wanted before one that carries only a
  // goal or a note, however new that one is. Under a choice that keeps record
  // lines, a version built while they were held back also qualifies and is
  // shorter: the fullest resume wins, the newest among equals.
  let best: WriterSource | null = fromLatest;
  for (const rev of [...all].sort((a, b) => b.revision_number - a.revision_number)) {
    const found = boundSource(rev, runId, choice);
    if (!found) continue;
    if (!best || (hasResume(found) && found.ownResumeText.trim().length > best.ownResumeText.trim().length)) best = found;
  }
  return { source: best, failed: false };
}

/** The run a stored artifact's check is bound to (an artifact has no Forge run of its own). */
export function artifactRunId(artifactId: string): string {
  return `artifact:${artifactId}`;
}

/**
 * Check it again. `input` is the parsed request body: { kind: "finish", ... }
 * or { kind: "artifact", artifactId }. A body with no kind is a finish state.
 */
export async function recheckDocs(input: unknown, userId: string | null, deps: RecheckDeps): Promise<RecheckResult> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "Invalid request" };
  const b = input as Record<string, unknown>;
  if (b.kind === "artifact") return recheckArtifact(b, userId, deps);

  // ---- a finish state ----
  const docs = b.documents;
  const source = (b.source && typeof b.source === "object" ? b.source : {}) as Record<string, unknown>;
  const runId = typeof b.runId === "string" ? b.runId.slice(0, 100) : "";
  if (!isDoc(docs) || !docs.resume.trim() || !runId) return { ok: false, status: 400, error: "Nothing to check yet." };
  // An artifact's run is the artifact path's own (review N2).
  if (runId.startsWith("artifact:")) return { ok: false, status: 400, error: "Nothing to check yet." };
  if (docs.resume.length > MAX_RENDER_CHARS || docs.letter.length > MAX_RENDER_CHARS) {
    return { ok: false, status: 413, error: "That is longer than a resume or letter can be." };
  }
  const checked = { resume: docs.resume, letter: docs.letter };
  const answers = Array.isArray(b.answers) ? b.answers.filter((a): a is string => typeof a === "string").slice(0, 400).map((a) => a.slice(0, 2000)) : [];
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);

  if (userId) {
    // Signed in: the server-held own words and, where it has them, the
    // server-held documents of this run (review N2).
    const store = deps.store;
    if (!store) return { ok: false, status: 500, error: "We couldn't check it just now." };
    const choice = recordChoiceFrom(source.recordChoice, source.keepInsideLines);
    const fromProfile = store.serverSource ? await store.serverSource(userId, source.keepInsideLines === true, choice) : null;
    const heldRev = await heldRevisionFor(userId, runId, store);
    const heldEv = (heldRev?.evidence ?? null) as Partial<RevisionEvidence> | null;
    // An account can reach this page with no stored profile, or with one that
    // holds a goal and no resume. Its own words are then the ones the server
    // saved, verified, for this run: never nothing, which would ask the person
    // to defend every line of their own resume.
    let held: WriterSource = fromProfile ?? { ownWords: "", ownResumeText: "", credentialsAnswer: "", credentialRows: [] };
    if (!hasResume(fromProfile)) {
      const recovered = await sourceFromRun(userId, runId, store, choice);
      // The history could not be read: say so, and sign nothing, whether the
      // profile is empty or holds a goal and no resume. A receipt over a source
      // with the resume missing is the failure this recovery exists to stop.
      if (recovered.failed) return { ok: false, status: 503, error: "We couldn't check it just now. Try again in a moment." };
      if (recovered.source && (hasResume(recovered.source) || !hasSource(fromProfile))) held = recovered.source;
    }
    const written = heldEv?.written ? { resume: heldEv.written.resume, letter: heldEv.written.letter } : checked;
    // Round 3 (review r1 H2): the kind of this run, from the version the server
    // holds for it; with none, the server cannot tell ("unknown": stricter rule).
    const kind: SourceKind = heldRev ? revisionKind(heldRev) : "unknown";
    // A Forge build's "each unchanged job was already checked against the
    // person's page" mark belongs to the run. It is read from the verified
    // version the server holds for this run (its receipt must name the run),
    // never from the request, and only while the run's kind still allows it.
    const assisted = rewordingAFor(kind) && receiptRunIs(heldEv, runId) && (heldEv?.grounding as { forgeAssisted?: unknown } | null | undefined)?.forgeAssisted === true;
    const grounding = withRewording(
      {
        ...(await runCheck(
          checked,
          { resumeText: [held.ownResumeText, held.ownWords].filter(Boolean).join("\n\n"), credentialsNote: held.credentialsAnswer || undefined, extra: answers },
          deps.verify,
          rewordingAFor(kind)
        )),
        ...(assisted ? { forgeAssisted: true } : {}),
      },
      kind
    );
    const signed = sign(written, grounding, userId, runId, held, deps, undefined, choice);
    if (deps.record) await deps.record(userId, runId, signed.nonce, signed.now);
    return { ok: true, grounding, receipt: signed.receipt, written, runCookie: null, evidence: held };
  }

  // Signed out: no server copy. A "check" receipt, for this browser's own files
  // only, and never rewording A (the server holds nothing to tell the kind from).
  const groundingOut = await runCheck(
    checked,
    {
      resumeText: str(source.resumeText),
      goalNarrative: str(source.goalNarrative),
      goals: Array.isArray(source.goals) ? source.goals.filter((g): g is string => typeof g === "string") : [],
      credentialsNote: str(source.credentialsNote),
      extra: answers,
    },
    deps.verify
  );
  const grounding = withRewording(groundingOut, "unknown");
  const signed = sign(checked, grounding, null, runId, writerSourceFrom(source), deps, "check");
  return { ok: true, grounding, receipt: signed.receipt, written: checked, runCookie: signed.runCookie };
}

async function recheckArtifact(b: Record<string, unknown>, userId: string | null, deps: RecheckDeps): Promise<RecheckResult> {
  if (!userId) return { ok: false, status: 401, error: "Sign in to check a saved resume." };
  const store = deps.store;
  if (!store) return { ok: false, status: 500, error: "We couldn't check it just now." };
  const artifactId = typeof b.artifactId === "string" ? b.artifactId : "";
  // Read AS the person: someone else's resume is simply not there.
  const art = artifactId ? await store.getArtifact(userId, artifactId) : null;
  if (!art || art.artifact_type !== "resume") return { ok: false, status: 404, error: "We could not find that resume." };
  const base = await baseRevisionFor(userId, art, store);
  // The stored text, as an export would print it (never a request's text).
  const resume = base ? textFromBase(art.content, base) : artifactText(art.content);
  if (!resume.trim()) return { ok: false, status: 409, error: "There is no resume text to check." };
  if (resume.length > MAX_RENDER_CHARS) return { ok: false, status: 413, error: "That is longer than a resume or letter can be." };
  const letter = base?.letter_text ?? "";
  const written = { resume, letter };

  // The person's own words, as the server holds them: the base revision's
  // stored evidence (when it was verified), else their stored upload and answers.
  const baseInput = base ? inputFromRevision(base) : null;
  const ev = baseInput?.evidence;
  const held: WriterSource | null =
    ev && ev.writerVerified
      ? { ownWords: ev.ownWords, ownResumeText: ev.ownResumeText, credentialsAnswer: ev.credentialsAnswer, credentialRows: ev.credentialRows }
      : store.serverSource
        ? await store.serverSource(userId, false)
        : null;
  const source: WriterSource = held ?? { ownWords: "", ownResumeText: "", credentialsAnswer: "", credentialRows: [] };
  // Fix lane check (Valjean defects 3 and 6; round 1, review B5 and S1): what the person already gave, read
  // fresh from their rows now. Their confirmed Master Draft details join what the second check reads; their
  // finished resumes' lines do not (checked once, card copy only). None of it enters ownWords.
  const given = store.personEvidence ? await store.personEvidence(userId, art.id).catch(() => NO_PERSON_EVIDENCE) : NO_PERSON_EVIDENCE;
  const answers = [
    ...(baseInput?.defendAnswers ?? []).map((a) => a.answer),
    ...(baseInput?.confirmedCredentials ?? []).map((c) => c.text),
    ...(baseInput?.keptTerms ?? []),
  ];
  // Round 3 (review r1 H2): the kind of the page being checked, worked out
  // the same way a rebuild does (lib/source-kind.ts), from the stored lineage.
  const lineage = base && store.listRevisions ? await store.listRevisions(userId, base.artifact_id).catch(() => [base]) : base ? [base] : [];
  // Review r2 L5: a page that is not the base version's own text is never classified from that version.
  // Integration r2 (H1): a page checked on another artifact's version (a Tailor fork) is page_only.
  const baseKind: SourceKind = base && base.artifact_id === art.id ? revisionKind(base, lineage, resume) : "page_only";
  const kind: SourceKind = baseKind === "own_words" && base && base.resume_text !== resume ? "unknown" : baseKind;
  const grounding = withRewording(await runCheck(written, { resumeText: [source.ownResumeText, source.ownWords, given.facts.join("\n")].filter(Boolean).join("\n\n"), extra: answers }, deps.verify, rewordingAFor(kind)), kind);
  const runId = artifactRunId(art.id);
  const signed = sign(written, grounding, userId, runId, source, deps);
  if (deps.record) await deps.record(userId, runId, signed.nonce, signed.now);

  // Save the checked version (server-made evidence, so it is stored as verified).
  // Integration r2 (H1): a base from another artifact (a Tailor's parent) is a fork.
  const edited = editInput(baseInput, resume, letter, { fork: !!base && base.artifact_id !== art.id });
  if (!edited.ok) return { ok: false, status: edited.reason === "too long" ? 413 : 400, error: "We couldn't check it just now." };
  const evidence: RevisionEvidence = {
    ...edited.input.evidence,
    ownWords: source.ownWords,
    ownResumeText: source.ownResumeText,
    credentialsAnswer: source.credentialsAnswer,
    credentialRows: source.credentialRows,
    written,
    grounding,
    writerReceipt: signed.receipt,
    writerVerified: true,
    runId,
    // Phase 6 integration (H1): a check of the writer's own version of this resume keeps that origin.
    ...(base && base.artifact_id === art.id && writerOriginOf(base) ? { writerOrigin: true } : { writerOrigin: undefined }),
  };
  const checked = withPersonEvidence({ ...edited.input, evidence }, given);
  const verdict = computeRevision(checked);
  const saved = await store.insertRevision(userId, revisionRecord(art.id, "refinery_edit", checked, verdict));
  if (saved.status !== "saved") return { ok: false, status: saved.status === "not_ready" ? 503 : 400, error: "We couldn't save the checked version." };
  const rev = saved.revision;
  return {
    ok: true,
    grounding,
    receipt: signed.receipt,
    written,
    runCookie: null,
    revision: {
      id: rev.id,
      artifactId: rev.artifact_id,
      number: rev.revision_number,
      status: rev.status,
      pageCount: rev.page_count,
      pageLimit: rev.page_limit,
      lengthChoice: rev.length_choice,
      openItems: Array.isArray(rev.open_items) ? rev.open_items : [],
      lengthItem: verdict.lengthItem,
      contentHash: rev.content_hash,
      reused: saved.reused,
      createdAt: rev.created_at,
    },
  };
}
