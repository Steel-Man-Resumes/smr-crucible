/**
 * Document Generation API — Resume + Cover Letter from Forge Output
 *
 * Takes Forge analysis data (narrative, strengths, skills, career paths, barriers)
 * plus optional original resume text. Returns structured resume + cover letter text.
 *
 * IP rate-limited (5/day), decision-logged.
 */

import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { forgeUserId } from "@/lib/session-policy";
import { withRateLimit } from "@/lib/withRateLimit";
import { buildForgeResumePrompts, type GenerateDocsInput } from "@/lib/forge-resume-prompt";
import { callAI, AI_PROVIDER } from "@/lib/ai-call";
import { MODEL_DEEP } from "@/lib/ai/models";
import { verifyGrounding, buildTrustedSource } from "@/lib/grounding-verify";
import { RESUME_SOURCE_MAX, sliceWithWarn } from "@/lib/limits";
import { plainPunctuation, plainPunctuationText, logDashSwaps } from "@/lib/legal-sanitize";
import { credentialStatuses, findOverstatedCredentialLines, findOverstatedCredentials } from "@/lib/credential-truth";
import { stripUnsupportedJobCities } from "@/lib/job-line-truth";
import { withholdRecordLines } from "@/lib/record-lines";
import { applyRecordChoice, keepSourceRecordLines, recordChoiceFrom, recordEntryLabel } from "@/lib/record-choice";
import { letterClosingStyle } from "@/lib/letter-style";
import { accountFlags } from "@/lib/grounding-accounting";
import { readRunCookie, runCookieHeader, writerReceipt, writerSourceFrom } from "@/lib/writer-receipt";
import { isUsableResume, ownNameOf, splitWriterOutput, stripWriterPreface, validateWriterChanges } from "@/lib/writer-changes";
import { changesNotAwaitingCards } from "@/lib/changes-gate";
import { buildFinishView } from "@/lib/finish-gate";
import { completeCredentialRows, readCredentialRows } from "@/lib/credential-rows";
import { restoreDateForms } from "@/lib/date-form";
import { cutUnsupportedExtraSentences, repairForgeResume } from "@/lib/forge-auto-repair";
import { acceptForgeQualityRevision, forgeQualityIssues, forgeQualityIssueCount } from "@/lib/forge-quality-pass";
import { normalizeResumeDutyWording } from "@/lib/explicit-duty-wording";
import { randomBytes } from "node:crypto";
import { revisionCaller } from "@/lib/revision-route";
import { loadRebuildSource, rebuildInputs, rebuildStore } from "@/lib/rebuild-source";
import { rewordingAFor, withRewording, type SourceKind } from "@/lib/source-kind";
import { isSameOriginJsonPost } from "@/lib/same-origin";

export const maxDuration = 120;

// Forge resume + cover letter generation is a DEEP task (models.ts doctrine):
// one-shot documents whose quality changes a real outcome.
const AI_MODEL = MODEL_DEEP;

/**
 * Remove placeholder contact details, and the separator left orphaned with them.
 *
 * A name and a city is a complete, correct contact line. A fake phone number is
 * not -- it reads as carelessness to the one reader who matters.
 */
function stripContactPlaceholders(text: string): string {
  const PLACEHOLDER =
    /\(?X{3}\)?[\s.-]*X{3}[\s.-]*X{4}|email@email\.com|your\.?email@|\[\s*(?:phone|email|your [^\]]+)\s*\]|\bXXX-XXX-XXXX\b/gi;
  return text
    .split("\n")
    .map((line) => {
      if (!PLACEHOLDER.test(line)) return line;
      PLACEHOLDER.lastIndex = 0;
      const kept = line
        .split("|")
        .map((p) => p.trim())
        .filter((p) => p && !new RegExp(PLACEHOLDER.source, "i").test(p));
      return kept.join(" | ");
    })
    .join("\n");
}

async function handlePost(request: Request) {
  // Existing anonymous receipts depend on this cookie. Keep the JSON path's
  // success-only rotation so a failed retry cannot invalidate saved work.
  if (!request.headers.get("accept")?.includes("application/x-ndjson") || readRunCookie(request.headers.get("cookie"))) return generateDocuments(request);
  const cookie = randomBytes(16).toString("hex");
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream({
    async start(controller) {
      const emit = (event: unknown) => { if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n")); };
      try {
        const response = await generateDocuments(request, emit, cookie);
        const data = await response.json();
        emit({ type: response.ok ? "done" : "error", ...data });
      } catch {
        emit({ type: "error", error: "Document generation failed. Please try again." });
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() { cancelled = true; },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "Set-Cookie": runCookieHeader(cookie) } });
}

async function generateDocuments(request: Request, progress?: (event: unknown) => void, streamCookie?: string) {
  const contentLength = request.headers.get("content-length");
  if (contentLength && parseInt(contentLength) > 1_000_000) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }

  try {
    // IP-rate-limited pre-auth Forge flow -- anonymous use is intentional (no
    // login wall before value). Attribute to a user when a session happens to exist.
    const session = await auth();
    // Never credited to a session that still owes its two-step code.
    const userId = forgeUserId(session);

    const body: GenerateDocsInput = await request.json();

    // Phase 6 (S1 round 2): a rebuild from a saved resume. The server reads it
    // AS the person and decides what counts as their own words
    // (lib/rebuild-source.ts); the request's resume text is never used for
    // it. `input` is what the writer reads; `sourceInput` is what the second
    // check, the backstops and the receipt count as the person's own words.
    let input: GenerateDocsInput = body;
    let sourceInput: GenerateDocsInput = body;
    // Round 3 (review r1 H2): the source kind this run is signed with. A Forge
    // run's resume text is what the person gave; a rebuild's kind is the server's.
    let sourceKind: SourceKind = "given";
    const rebuildFrom = (body as unknown as Record<string, unknown>).rebuildFrom;
    if (rebuildFrom !== undefined) {
      // Review r1 L1: a rebuild reads stored data and records a newer receipt: same-origin JSON only.
      if (!isSameOriginJsonPost(request.headers)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
      const caller = await revisionCaller();
      if (!caller.ok || !userId || caller.userId !== userId) {
        return NextResponse.json({ error: "Sign in to build from a saved resume." }, { status: 401 });
      }
      const rb = typeof rebuildFrom === "string" && rebuildFrom ? await loadRebuildSource(caller.userId, rebuildFrom, await rebuildStore()) : null;
      if (!rb) return NextResponse.json({ error: "We couldn't open that resume." }, { status: 404 });
      const r = rebuildInputs(body, rb);
      input = r.writer;
      sourceInput = r.source;
      sourceKind = rb.origin;
    }

    // DEC-51: one record choice for the writer, the source, the post-pass and the receipt.
    const recordChoice = recordChoiceFrom(body.recordChoice, body.keepInsideLines);
    input = { ...input, recordChoice, keepInsideLines: recordChoice === "facility" };
    sourceInput = { ...sourceInput, recordChoice, keepInsideLines: recordChoice === "facility" };
    const keepSource = keepSourceRecordLines(recordChoice);

    if (!input.narrative && !input.strengths && !input.skills?.length) {
      return NextResponse.json(
        { error: "No Forge output data provided. Run the analysis first." },
        { status: 400 }
      );
    }

    const startTime = Date.now();

    // Generate resume and cover letter in parallel
    // Attach the failure handler immediately while resume generation/checking runs.
    const coverPending = generateCoverLetter(input, userId).then(
      (text) => ({ text, error: null as unknown }), (error: unknown) => ({ text: "", error }));
    progress?.({ type: "stage", message: "Writing from your own work history." });
    const resumeReply = await generateResume(input, userId);
    // Phase 6 (S2): the writer's reply is the resume, then its CHANGES block.
    // The block is cut off here, before any check reads the resume, and is
    // never part of what ships as the resume.
    const { resume: splitResume, changes: rawChanges } = splitWriterOutput(resumeReply);
    // Jean run 2026-11-05: anything the writer said above the person's name
    // (a caveat, a scope question) is cut before any check reads the page.
    const { resume: firstResume, preface } = stripWriterPreface(splitResume, ownNameOf(sourceInput.resumeText));
    if (preface) console.warn(`[generate-docs] writer preface cut (${preface.length} chars): ${preface.slice(0, 120)}`);
    let resumeRaw = firstResume;
    // Review M3: never check, sign or return an empty page. A reply that was
    // only a change list (or nothing) is an error the person can retry.
    if (!isUsableResume(resumeRaw)) {
      console.error("[generate-docs] the writer returned no resume text");
      return NextResponse.json({ error: "The writer did not return a resume. Please try again." }, { status: 502 });
    }

    // Post-generation grounding gate (F2): claim-trace each document back to what
    // the user actually gave us and strip/generalize anything invented. The prompt
    // TRUTH GATE is necessary but the model overrides it under thin inputs (Sol's
    // "buffers and scrubbers", "clean safety record"), so this AI verify pass is
    // load-bearing. Fail-open -- a verifier hiccup never blocks or mangles a resume.
    // Source = ONLY the user's own material (their resume text + their own words),
    // never the AI-derived narrative, so invention can't launder itself as source.
    const groundingSource = buildTrustedSource({
      resumeText: sourceInput.resumeText,
      userText: [
        sourceInput.goalNarrative,
        sourceInput.hookNarrative,
        (sourceInput.goals || []).join(", "),
        typeof sourceInput.credentialsNote === "string" ? sourceInput.credentialsNote.slice(0, 1000) : undefined,
      ],
    });

    progress?.({ type: "stage", message: "Checking the resume against your facts." });
    const coverCheckPending = coverPending.then(async (reply) => {
      if (reply.error) throw reply.error;
      return { raw: reply.text, check: await verifyGrounding({ sourceText: groundingSource, output: reply.text, kind: "cover_letter", askSupervision: rewordingAFor(sourceKind) }) };
    }).then((result) => ({ result, error: null as unknown }), (error: unknown) => ({ result: null, error }));
    let resumeCheck = await verifyGrounding({ sourceText: groundingSource, output: resumeRaw, kind: "resume", askSupervision: rewordingAFor(sourceKind) });
    const initialQualityIssues = resumeCheck.verifierRan ? forgeQualityIssues(resumeCheck.text) : [];
    let qualityImproved = false;
    // A weak first draft gets one extra writing pass. The checked first draft
    // stays the fallback: the retry must preserve job headers, credentials,
    // every number and the number of bullets under each job, then pass the
    // independent truth check again with fewer writing findings.
    if (initialQualityIssues.length && rewordingAFor(sourceKind)) {
      try {
        progress?.({ type: "stage", message: "Polishing the wording against your work history." });
        const sourceForPolish = buildTrustedSource({
          resumeText: withholdRecordLines(sourceInput.resumeText, keepSource).kept,
          userText: [sourceInput.goalNarrative, sourceInput.hookNarrative, (sourceInput.goals || []).join(", "), sourceInput.credentialsNote],
        });
        const qualityDeadline = new AbortController();
        const qualityTimer = setTimeout(() => qualityDeadline.abort(), 25_000);
        const polishedRaw = await callClaude(
          "Improve the writing of this general resume. Keep every job header, date, employer, credential and number exactly as written. Keep the same number of bullets under each job. Rewrite weak summary and bullet wording using only the person's source. Do not invent a result, tool, skill, setting or scope. Return only the revised resume in plain text, with no commentary or change list.",
          `PERSON'S SOURCE:\n${sliceWithWarn(sourceForPolish, RESUME_SOURCE_MAX, "generate-docs.qualitySource")}\n\nCURRENT RESUME:\n${resumeCheck.text}\n\nFIX THESE WRITING ISSUES:\n${initialQualityIssues.map((i) => `- ${i.line}: ${i.why}`).join("\n")}`,
          userId,
          5500,
          qualityDeadline.signal
        ).finally(() => clearTimeout(qualityTimer));
        const polished = splitWriterOutput(polishedRaw).resume;
        if (isUsableResume(polished)) {
          const checked = await verifyGrounding({ sourceText: groundingSource, output: polished, kind: "resume", askSupervision: rewordingAFor(sourceKind) });
          if (checked.verifierRan && acceptForgeQualityRevision(resumeCheck.text, checked.text, groundingSource)) {
            resumeRaw = polished;
            resumeCheck = checked;
            qualityImproved = true;
          }
        }
      } catch {
        // The first checked resume remains available when the optional polish fails.
      }
    }

    // A prompt rule is an instruction, not a guarantee. The output format
    // itself used to DEMONSTRATE "(XXX) XXX-XXXX | email@email.com", and when a
    // person supplied no phone or email the model copied the example onto the
    // finished resume. That document gets sent to an employer without being
    // re-read. Deterministic sweep, belt-and-braces like plainPunctuation.
    const swapLog = logDashSwaps("generate-docs");
    // Deterministic backstops on what the model added. An employer city the
    // person never gave is removed (a missing city harms no one). A sentence or
    // line that may overstate a credential is flagged for the person to check,
    // never deleted.
    const statuses = credentialStatuses(groundingSource);
    const cityCheck = stripUnsupportedJobCities(
      plainPunctuation(stripContactPlaceholders(resumeCheck.text), swapLog),
      groundingSource,
      { homeLocation: typeof input.preferences?.location === "string" ? input.preferences.location : undefined }
    );
    // Dates stay in the form the person gave them ("8/2021" stays "8/2021"):
    // a job line the writer shortened to years gets the person's form back.
    const dateForms = restoreDateForms(cityCheck.text, groundingSource);
    if (dateForms.restored) console.warn(`[date-form] generate-docs: put back ${dateForms.restored} date range(s) in the person's own form`);
    const earlySource = writerSourceFrom(sourceInput as unknown as Record<string, unknown>);
    const repaired = repairForgeResume(dateForms.text, earlySource.ownResumeText, earlySource.ownWords);
    // DEC-51 on the WRITTEN page (Troy 2026-10-15): inside entries come off, or
    // read as the state, whatever the writer did with the words around them.
    const recordPass = applyRecordChoice(repaired.text, "", recordChoice, sourceInput.resumeText);
    // Only rewrite explicit verbs on lines still present after record choice.
    // This cannot recover withheld entries or fill missing source duties.
    const dutyWording = normalizeResumeDutyWording(recordPass.resume);
    repaired.repairs.push(...dutyWording.repairs.map((repair) => ({ kind: "claim" as const, ...repair })));
    let resume = dutyWording.text;
    let earlyAccounting = accountFlags([{ doc: "resume", flags: resumeCheck.flags, original: resumeRaw, final: resume }]);
    let earlyGrounding = withRewording({
      ...earlyAccounting, flags: resumeCheck.flags, hasFabrication: resumeCheck.hasFabrication,
      verifierRan: resumeCheck.verifierRan, verifierRanByDoc: { resume: resumeCheck.verifierRan },
      forgeAssisted: rewordingAFor(sourceKind),
    }, sourceKind);
    let earlyView = buildFinishView({ resumeText: resume, ownWords: earlySource.ownWords, defendAnswers: [],
      written: { resume, letter: "" }, grounding: earlyGrounding,
      credentialsAnswer: earlySource.credentialsAnswer || undefined,
      credentialRows: completeCredentialRows(readCredentialRows(earlySource.credentialRows)), ownResumeText: earlySource.ownResumeText || undefined });
    const resumeSentenceFix = cutUnsupportedExtraSentences(resume, earlyView.openItems, "resume", groundingSource);
    if (resumeSentenceFix.repairs.length) {
      resume = resumeSentenceFix.text;
      repaired.repairs.push(...resumeSentenceFix.repairs);
      earlyAccounting = accountFlags([{ doc: "resume", flags: resumeCheck.flags, original: resumeRaw, final: resume }]);
      earlyGrounding = withRewording({
        ...earlyAccounting, flags: resumeCheck.flags, hasFabrication: resumeCheck.hasFabrication,
        verifierRan: resumeCheck.verifierRan, verifierRanByDoc: { resume: resumeCheck.verifierRan },
        forgeAssisted: rewordingAFor(sourceKind),
      }, sourceKind);
      earlyView = buildFinishView({ resumeText: resume, ownWords: earlySource.ownWords, defendAnswers: [],
        written: { resume, letter: "" }, grounding: earlyGrounding,
        credentialsAnswer: earlySource.credentialsAnswer || undefined,
        credentialRows: completeCredentialRows(readCredentialRows(earlySource.credentialRows)), ownResumeText: earlySource.ownResumeText || undefined });
    }
    const earlyChanges = resumeCheck.verifierRan ? changesNotAwaitingCards(validateWriterChanges(rawChanges, {
      ownResumeText: withholdRecordLines(input.resumeText, keepSource).kept,
      finalResume: resume, keepInsideLines: input.keepInsideLines === true,
    }), earlyView) : [];
    progress?.({ type: "resume", resume, changes: earlyChanges, message: "Your resume is written. Finishing the letter and final checks." });
    const coverResult = await coverCheckPending;
    if (!coverResult.result) throw coverResult.error;
    const { raw: coverLetterRaw, check: coverCheck } = coverResult.result;
    let coverLetter = applyRecordChoice(resume, plainPunctuation(stripContactPlaceholders(coverCheck.text), swapLog), recordChoice, sourceInput.resumeText).letter;
    const letterView = buildFinishView({ resumeText: resume, ownWords: earlySource.ownWords, defendAnswers: [],
      coverLetterText: coverLetter, written: { resume, letter: coverLetter },
      grounding: withRewording({ ...earlyGrounding, flags: [...resumeCheck.flags, ...coverCheck.flags],
        verifierRan: resumeCheck.verifierRan && coverCheck.verifierRan,
        verifierRanByDoc: { resume: resumeCheck.verifierRan, cover_letter: coverCheck.verifierRan },
        hasFabrication: resumeCheck.hasFabrication || coverCheck.hasFabrication }, sourceKind),
      credentialsAnswer: earlySource.credentialsAnswer || undefined,
      credentialRows: completeCredentialRows(readCredentialRows(earlySource.credentialRows)), ownResumeText: earlySource.ownResumeText || undefined });
    const letterSentenceFix = cutUnsupportedExtraSentences(coverLetter, letterView.openItems, "letter", groundingSource);
    if (letterSentenceFix.repairs.length) {
      coverLetter = letterSentenceFix.text;
      repaired.repairs.push(...letterSentenceFix.repairs);
    }
    const credentialChecks = [
      ...findOverstatedCredentialLines(resume, statuses).map((claim) => ({ claim, doc: "resume" as const })),
      ...findOverstatedCredentials(coverLetter, statuses, { firstPerson: true }).map((claim) => ({ claim, doc: "cover_letter" as const })),
    ];
    if (cityCheck.removed || credentialChecks.length) {
      console.warn(
        `[added-facts] generate-docs: removed ${cityCheck.removed} unsupported employer city(ies); flagged ${credentialChecks.length} possible credential overstatement(s)`
      );
    }
    // Count what the check actually did, from the text itself: a flag is "removed"
    // only if its phrase was in the original and is gone from what the person
    // receives. A flag whose phrase survived, or that can't be matched, is left for
    // the person to check. The page must never call a document clean on the
    // strength of a flag count (a letter kept "renewable" under that promise).
    const accounting = accountFlags([
      { doc: "resume", flags: resumeCheck.flags, original: resumeRaw, final: resume },
      { doc: "cover_letter", flags: coverCheck.flags, original: coverLetterRaw, final: coverLetter },
    ]);
    const clean = (claim: string) => plainPunctuationText(claim).text.slice(0, 200);
    const known = new Set(accounting.outcomes.map((o) => `${o.doc}|${o.claim.toLowerCase()}`));
    const outcomes = [
      ...accounting.outcomes,
      // Cities the backstop took out are real removals.
      ...cityCheck.removedCities.map((claim) => ({ claim: clean(claim), doc: "resume" as const, status: "removed" as const })),
      // Credential lines are left in place and listed for the person to check,
      // under their own label: they are not something the truth check tried to cut.
      ...credentialChecks
        .filter((c) => !known.has(`${c.doc}|${clean(c.claim).toLowerCase()}`))
        .map((c) => ({ claim: clean(c.claim), doc: c.doc, status: "credential" as const })),
    ];
    const removedCount = accounting.removed + cityCheck.removed;
    // Reworded, still-there and also-in items: what the truth check flagged that
    // may still be there. Credential items are counted by the page on their own.
    const residualCount = outcomes.filter((o) => o.status === "still_there" || o.status === "changed" || o.status === "also_in").length;
    const groundingFlags = [...resumeCheck.flags, ...coverCheck.flags];
    const groundingApplied = resumeCheck.applied || coverCheck.applied;
    const hasFabrication = resumeCheck.hasFabrication || coverCheck.hasFabrication;

    // What t.ROY changed from the person's own page, for the live reveal. Kept
    // only where the old line is the person's and the new line is on the
    // FINAL resume (after the truth check and every backstop). Display only:
    // not part of what the receipt signs, never used to save anything.
    // Phase 6 integration (M2): in a rebuild `input.resumeText` is the page the writer
    // started from (never the person's own words); `old` lines are checked against it.
    const validChanges = validateWriterChanges(rawChanges, {
      ownResumeText: withholdRecordLines(input.resumeText, keepSource).kept,
      finalResume: resume,
      keepInsideLines: input.keepInsideLines === true,
    });

    const latencyMs = Date.now() - startTime;

    // Log decision for JBS compliance
    try {
      const { logDecision } = await import("@crucible/core");
      await logDecision({
        userId: userId ?? null,
        sessionId: input.sessionId ?? null,
        contextPage: "generate-docs",
        modelProvider: AI_PROVIDER,
        modelId: AI_MODEL,
        input: JSON.stringify({
          has_resume: !!input.resumeText,
          strengths_count: (input.strengths || input.narrative?.strengths || []).length,
          skills_count: (input.skills || []).length,
          career_paths_count: (input.career_paths || []).length,
        }),
        explanation:
          "Generated resume and cover letter documents from Forge analysis output",
        outputSummary: {
          type: "document_generation",
          resume_length: resume.length,
          cover_letter_length: coverLetter.length,
          grounding_flags: groundingFlags.length,
          grounding_applied: groundingApplied,
          changes_count: validChanges.length,
        },
        latencyMs,
      });
    } catch (err) {
      console.error("Decision log failed (generate-docs):", err);
    }

    // What was held back from the source (never silently): the page lists it and
    // offers to put it back.
    const { withheld: sourceWithheld } = withholdRecordLines(input.resumeText, keepSource);
    // The card lists what the reader will not see: source lines held back, and
    // inside entries the pass took off (or renamed) on the written page.
    const withheldLines = Array.from(new Set([...sourceWithheld, ...recordPass.entries.map((e) => recordEntryLabel(e, recordChoice))])).slice(0, 20);
    const keptInsideLines = recordChoice === "facility";

    // Round 3 (review r1 H2): rewording A is opt-in, stamped here from the
    // server's own source kind (lib/source-kind.ts); never carried in.
    const grounding = withRewording({
        hasFabrication,
        applied: groundingApplied,
        removed: removedCount,
        residual: residualCount,
        flags: groundingFlags,
        // Per flag: which document, and whether its phrase is gone or still there.
        outcomes,
        // Whether the check actually RAN. It fails open by design -- a missing
        // key, a timeout or an unparseable reply returns the document
        // untouched -- but that used to be invisible from here, so an outage
        // and a clean pass looked identical to every caller and to the user.
        // An unverified document is not a verified one, and the page has to be
        // able to tell the difference to say so honestly.
        verifierRan: resumeCheck.verifierRan && coverCheck.verifierRan,
        // Per document, so the page can say which one went unchecked.
        verifierRanByDoc: { resume: resumeCheck.verifierRan, cover_letter: coverCheck.verifierRan },
        forgeAssisted: rewordingAFor(sourceKind),
        forgeRepairs: repaired.repairs,
        qualityPass: { attempted: initialQualityIssues.length > 0, improved: qualityImproved, remaining: forgeQualityIssueCount(resume) },
        hasFabricationByDoc: { resume: resumeCheck.hasFabrication, cover_letter: coverCheck.hasFabrication },
        // The check reported a problem in this document but named no phrase of its own.
        unnamedByDoc: {
          resume: resumeCheck.hasFabrication && !resumeCheck.flags.some((f) => f.claim.trim()),
          cover_letter: coverCheck.hasFabrication && !coverCheck.flags.some((f) => f.claim.trim()),
        },
        changed: accounting.changed,
        unmatched: accounting.unmatched,
    }, sourceKind);
    // Phase 5 R1 (review M1): the server's signature over exactly what it
    // wrote and what its check found. A saved version counts these only
    // with a matching receipt (lib/writer-receipt.ts).
    // Bound to this account (or, signed out, this run), this run, this
    // generation (a nonce) and the own-words source the SERVER works out from
    // the writer's own inputs (reviews M-B, H2). Signed in, the newest nonce
    // per run is kept, so an older receipt cannot stand in for this one.
    const raw = sourceInput as unknown as Record<string, unknown>;
    const runId = typeof raw.runId === "string" ? raw.runId.slice(0, 100) : "";
    const nonce = randomBytes(16).toString("hex");
    const issuedAt = Date.now();
    // Signed out: a fresh run cookie with every generation (HttpOnly, set
    // below), and the receipt bound to it (review r3 L-1).
    const runCookie = userId ? undefined : streamCookie ?? randomBytes(16).toString("hex");
    // Phase 6 integration (H3): a change whose new line waits on a card (a people
    // claim set aside to ask, a fact to confirm) is not a finished fix and is not
    // shown. Read from this server's own finish gate over the final documents,
    // with the same own words the receipt is bound to.
    const ownSource = writerSourceFrom(raw);
    const cardView = buildFinishView({
      resumeText: resume,
      ownWords: ownSource.ownWords,
      defendAnswers: [],
      coverLetterText: coverLetter,
      written: { resume, letter: coverLetter },
      grounding,
      credentialsAnswer: ownSource.credentialsAnswer || undefined,
      credentialRows: completeCredentialRows(readCredentialRows(ownSource.credentialRows)),
      ownResumeText: ownSource.ownResumeText || undefined,
    });
    const changes = changesNotAwaitingCards(validChanges, cardView);
    const receipt = writerReceipt({ resume, letter: coverLetter }, grounding, {
      userId: userId ?? null,
      runId,
      source: writerSourceFrom(raw),
      nonce,
      now: issuedAt,
      cookie: runCookie,
      choice: recordChoice,
    });
    if (userId && runId) {
      const { recordWriterReceipt } = await import("@crucible/core");
      await recordWriterReceipt(userId, runId, nonce, issuedAt).catch((e: unknown) => console.error("writer receipt record failed:", (e as Error)?.message || e));
    }
    const out = NextResponse.json({
      resume,
      coverLetter,
      withheldLines,
      keptInsideLines,
      recordChoice,
      recordEntries: recordPass.entries,
      recordSwaps: recordPass.swaps,
      grounding,
      receipt,
      changes,
      // A rebuild: the own-words source the receipt is bound to, so the finish
      // page checks against exactly that (its run evidence), never the page.
      // (For a rebuild `raw` is the server's source, never the request's.)
      ...(rebuildFrom !== undefined ? { evidence: writerSourceFrom(raw) } : {}),
      generated_at: new Date().toISOString(),
    });
    if (runCookie) out.headers.append("Set-Cookie", runCookieHeader(runCookie));
    return out;
  } catch (error: any) {
    console.error("Document generation error:", error);
    return NextResponse.json(
      { error: "Document generation failed. Please try again." },
      { status: 500 }
    );
  }
}

// --- Claude API helper ---

async function callClaude(
  systemPrompt: string,
  userMessage: string,
  userId: string | null | undefined,
  maxTokens = 4000,
  signal?: AbortSignal
): Promise<string> {
  return callAI(systemPrompt, [{ role: "user", content: userMessage }], maxTokens, MODEL_DEEP, { userId, endpoint: "generate-docs" }, signal);
}

// --- Resume Generation ---

async function generateResume(input: GenerateDocsInput, userId: string | null | undefined): Promise<string> {
  // Prompt text lives in lib/forge-resume-prompt.ts, built from the shared
  // resume rulebook (truth rules via the context library, page rules there).
  const { system, user } = buildForgeResumePrompts(input);
  // Room for the resume and its CHANGES block (up to 40 short entries after it).
  return await callClaude(system, user, userId, 6500);
}

// --- Cover Letter Generation ---

async function generateCoverLetter(input: GenerateDocsInput, userId: string | null | undefined): Promise<string> {
  const strengths = input.strengths || input.narrative?.strengths || [];
  const skills = input.skills || [];
  const careerPaths = input.career_paths || [];
  const barriers = input.barriers || [];
  const narrative = input.narrative || {};
  const closingStyle = letterClosingStyle(
    (input.resumeText || "").split("\n").find((l) => l.trim()) || narrative.headline || ""
  );

  const system = `You are a cover letter writer for Steel Man Resumes. You write compelling, confident cover letters for people re-entering the workforce.

RULES:
- Write a GENERIC cover letter template, not targeted to a specific employer.
- The letter should work for any employer in their target career path(s).
- Use [Company Name] and [Hiring Manager] as placeholders ONLY for the employer name and contact.
- Everything else must use REAL data from the person's profile.
- Two or three short paragraphs, with no minimum word count. A thin source should produce a brief letter, even under 100 words. Professional tone with warmth. Never add claims or repeat facts to fill space.
- Do not raise a record, incarceration, supervision or any justice involvement in the letter, and never add or hint at it. That conversation is the person's to have in person. If the work history includes work done inside, you may describe the work itself (the duties and skills) without naming the facility.
- Do NOT explain employment gaps. Simply focus on what the candidate brings.
- TRUTH GATE: never fabricate achievements, experience, numbers, certifications, or personal facts (transportation, availability, physical capability, references). Every claim must come from the profile data provided.
- OPENING: never open with "I am writing to express my interest", "I am writing to apply", or "My name is". Start with a real fact from the profile: what the person does now, or something they fixed, built, ran or trained. Name the role within the first two sentences.
- FACTS AS GIVEN: state every fact the way the profile states it, in every sentence, not only the opening. Do not build a scene around it, count jobs or achievements the person did not count, or add comparisons, metaphors, causes, consequences, settings or reactions the person did not give ("so orders move without hold-ups", "during busy dinner service", "before a run turns into a bin of bad parts"). "I fixed the ice machine drain twice" stays exactly that size. End a paragraph after its sourced duties instead of adding an interpretive wrap-up.
- SOURCES: WORK HISTORY EXCERPT is the person's own words. ABOUT, SUMMARY, KEY STRENGTHS and TOP SKILLS are earlier AI analysis: targeting context, never evidence about the person, even when their own words are silent. Every duty, skill and trait must be supported by their own words. Never infer frequency, work habits, operating conditions, lessons learned, multitasking or results from a job title or an ordinary duty. "Did safety audits" supports "Ran safety audits", not what was inspected. "Answered phones and helped customers" supports those duties, not solving problems or staying calm under pressure. Never repeat a claim about character or reliability unless the work history says it.
- CLOSING: never use "I would welcome the opportunity", "I would welcome the chance", "Thank you for your time and consideration", "Thanks for reading", "asset to your team", "eager to bring", or "fast-paced environment". For THIS letter: ${closingStyle}
- REPEATS: never repeat a sentence, a list or a phrase you already used in the letter.
- CREDENTIAL STATUS: a finished course, class or training is not a certification or license unless the person says they passed or are certified. An expired, suspended or revoked credential is not current: never call it current, active, valid or renewable.
- VOICE: write the way a capable person talks to someone they respect. Contractions are fine ("I'm", "I've", "I'd"). Mix short sentences with longer ones. Build the letter around this person's facts so it could not be mistaken for anyone else's letter.
- Never use a dash as punctuation: no em dash and no "--". Use a period or a comma, or reword the sentence. No contrast sentences: never write "not X, but Y", "X, not Y", "X, not just Y", "more than just X" or "you're not X, you're Y". Say the positive point directly. Hyphens inside words (no-cost, part-time) are fine.`;

  const parts: string[] = [];

  if (narrative.headline) parts.push(`ABOUT: ${narrative.headline}`);
  if (narrative.summary) parts.push(`SUMMARY: ${narrative.summary}`);

  if (strengths.length > 0) {
    parts.push(
      `KEY STRENGTHS:\n${strengths.map((s) => `- ${s.title}: ${s.evidence}`).join("\n")}`
    );
  }

  if (skills.length > 0) {
    parts.push(`TOP SKILLS: ${skills.slice(0, 10).map((s) => s.name).join(", ")}`);
  }

  if (careerPaths.length > 0) {
    parts.push(
      `TARGET CAREER AREA: ${careerPaths[0].title} (${careerPaths[0].industry || "various industries"})`
    );
  }

  // NEVER include barriers in written documents. Disclosure happens in interviews only.

  if (input.resumeText) {
    // Strip incarceration-related content before sending to AI
    const cleanedResume = withholdRecordLines(input.resumeText, keepSourceRecordLines(recordChoiceFrom(input.recordChoice, input.keepInsideLines))).kept;
    parts.push(
      `WORK HISTORY EXCERPT:\n${sliceWithWarn(cleanedResume, RESUME_SOURCE_MAX, "generate-docs.coverLetter.resumeText")}`
    );
  }

  if (input.goals?.length) {
    parts.push(`GOALS: ${input.goals.join(", ")}`);
  }

  const prompt = `Write a professional cover letter using the data below.

${parts.join("\n\n")}

FORMAT (plain text):
Dear [Hiring Manager],

[Opening paragraph: a real fact from the profile, stated as given, and the role they want]

[Middle paragraph(s): their strongest qualifications, specific achievements, and what they bring]

[Closing paragraph: follow the CLOSING rule for this letter. No availability, start date or schedule.]

Sincerely,
[Name from resume or "Candidate"]

IMPORTANT:
- Use [Company Name] and [Hiring Manager] as the ONLY placeholders.
- Everything else must be real: real skills, real achievements, real strengths.
- Keep the body as short as the source requires. No minimum word count, invented detail or filler.
- Do not mention barriers, gaps, or anything the person would have to explain. That conversation happens in person.`;

  return await callClaude(system, prompt, userId);
}

export const POST = withRateLimit(handlePost, {
  mode: "forge",
  endpoint: "generate-docs",
});
