/**
 * A signed-in "check it again" on an account with no stored profile used to
 * check the person's resume against nothing, sign that, and hand the empty
 * source back to the page, so every later save asked them to defend every
 * line. Fictional people and fake stores only. No AI, no database.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFinishView, jobHeaderLines } from "../finish-gate";
import { cleanRevisionInput, computeRevision, revisionRecord } from "../revision-status";
import { withRewording } from "../source-kind";
import { recheckDocs } from "../forge-recheck";
import { writerSourceFrom, writerReceipt, sourceHash, readReceipt } from "../writer-receipt";
import { resumeTextToDocument } from "../revision-to-doc";
import type { RevisionStore } from "../revision-save";
import { fakeRevisionStore } from "./fixtures/fake-revision-store";

const UID = "00000000-0000-4000-8000-0000000000a1";
const FORGE = "00000000-0000-4000-8000-0000000000fa";
const UPLOAD = `DANA REYES
Springfield, IL | 555-0142 | dana.reyes@example.com

WORK EXPERIENCE
Warehouse Associate | Midstate Distribution | 8/2021 - Present
Responsible for loading trucks
Responsible for inventory counts

Line Cook | Corner Diner | 3/2018 - 7/2021
Responsible for prep and grill

EDUCATION
Springfield High School, Diploma, 2017`;
const PAGE = `DANA REYES
Springfield, IL | 555-0142 | dana.reyes@example.com

PROFESSIONAL EXPERIENCE
Warehouse Associate | Midstate Distribution | 8/2021 - Present
- Load outbound trucks
Line Cook | Corner Diner | 3/2018 - 7/2021
- Prepped food and worked the grill

EDUCATION
Diploma | Springfield High School | 2017`;
const BASE = { verifierRan: true, verifierRanByDoc: { resume: true, cover_letter: true }, removed: 0, residual: 0, unmatched: 0, outcomes: [] };

let nonce = 0;
const verifyFake = async (p: { output: string }) => ({ text: p.output, hasFabrication: false, applied: false, flags: [], verifierRan: true });
const deps = (store: RevisionStore) => ({ verify: verifyFake as never, random: () => `n${++nonce}`.padEnd(32, "0"), store });

/** A Forge resume with one verified build of `runId`. `profile` is the account's stored upload (undefined: no profile row). */
async function account(opts: { profile?: string; assisted?: boolean; runId?: string; upload?: string; recordChoice?: string; verified?: boolean } = {}) {
  const runId = opts.runId ?? "run-1";
  const f = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }], opts.profile);
  const own = writerSourceFrom({ resumeText: opts.upload ?? UPLOAD, recordChoice: opts.recordChoice });
  const grounding = withRewording({ ...BASE, ...(opts.assisted ? { forgeAssisted: true } : {}) }, "given");
  const save = async (source: typeof own) => {
    const c = cleanRevisionInput(
      { resumeText: PAGE, coverLetterText: "", written: { resume: PAGE, letter: "" }, grounding, writerVerified: opts.verified !== false, runId, ...source,
        writerReceipt: writerReceipt({ resume: PAGE, letter: "" }, grounding, { userId: UID, runId, source, nonce: `${++nonce}`.padStart(32, "0"), now: Date.now() }) },
      { trusted: true }
    );
    assert.ok(c.ok);
    await f.store.insertRevision(UID, revisionRecord(FORGE, "forge_finish", c.input, computeRevision(c.input)));
  };
  await save(own);
  return { f, own, save };
}
const recheck = (store: RevisionStore, extra: Record<string, unknown> = {}) =>
  recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {}, ...extra }, UID, deps(store));
const viewOf = (r: Awaited<ReturnType<typeof recheck>>) => {
  assert.ok(r.ok);
  const ev = r.evidence as { ownWords: string; ownResumeText: string };
  return buildFinishView({ resumeText: PAGE, ownWords: ev.ownWords, ownResumeText: ev.ownResumeText || undefined, defendAnswers: [], written: r.written, grounding: r.grounding });
};

test("no stored profile: the recheck reads the run's own verified source, and signs that", async () => {
  const { f, own } = await account();
  const r = await recheck(f.store);
  assert.ok(r.ok);
  const ev = r.evidence as { ownWords: string; ownResumeText: string };
  assert.equal(ev.ownResumeText, own.ownResumeText);
  assert.equal(ev.ownWords, own.ownWords);
  assert.equal(readReceipt(r.receipt)?.src, sourceHash(r.evidence as never), "the receipt is bound to the recovered source");
});

test("no stored profile: the list after a recheck is the list before it (it does not grow)", async () => {
  const { f, own } = await account({ assisted: true });
  const before = buildFinishView({ resumeText: PAGE, ownWords: own.ownWords, ownResumeText: own.ownResumeText, defendAnswers: [], written: { resume: PAGE, letter: "" }, grounding: withRewording({ ...BASE, forgeAssisted: true }, "given") });
  const after = viewOf(await recheck(f.store));
  assert.deepEqual(after.openItems.map((i) => JSON.stringify(i)).sort(), before.openItems.map((i) => JSON.stringify(i)).sort());
});

test("an empty stored profile is treated the same as none", async () => {
  const { f, own } = await account({ profile: "" });
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.equal((r.evidence as { ownResumeText: string }).ownResumeText, own.ownResumeText);
});

test("a stored profile still wins over the run's saved source", async () => {
  const other = UPLOAD.replace("Corner Diner", "Harbor Grill");
  const { f } = await account({ profile: other });
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.match((r.evidence as { ownResumeText: string }).ownResumeText, /Harbor Grill/);
});

test("a version already saved with an empty source does not hide the older good one", async () => {
  const { f, own, save } = await account();
  await save({ ownWords: "", ownResumeText: "", credentialsAnswer: "", credentialRows: [] });
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.equal((r.evidence as { ownResumeText: string }).ownResumeText, own.ownResumeText);
});

test("another run's source is never borrowed, and an unverified version is never trusted", async () => {
  const a = await account({ runId: "run-other" });
  const r1 = await recheck(a.f.store);
  assert.ok(r1.ok);
  assert.equal((r1.evidence as { ownResumeText: string }).ownResumeText, "");
  assert.equal(r1.grounding.sourceKind, "unknown");
  const b = await account({ verified: false });
  const r2 = await recheck(b.f.store);
  assert.ok(r2.ok);
  assert.equal((r2.evidence as { ownResumeText: string }).ownResumeText, "");
});

test("text in the request is never taken as the person's source", async () => {
  const { f } = await account({ runId: "run-other" });
  const r = await recheck(f.store, { source: { resumeText: UPLOAD + "\nChief Executive Officer | Anything Inc | 2001 - 2020", ownWords: "anything", ownResumeText: "anything" } });
  assert.ok(r.ok);
  assert.deepEqual([(r.evidence as { ownWords: string }).ownWords, (r.evidence as { ownResumeText: string }).ownResumeText], ["", ""]);
});

test("the record choice in force now is applied to a recovered source (it can only take lines away)", async () => {
  const inside = UPLOAD.replace("EDUCATION", "Kitchen Worker | Stateville Correctional Center | 2014 - 2017\nCooked for 900 people a day\n\nEDUCATION");
  const { f, own } = await account({ upload: inside, recordChoice: "facility" });
  assert.match(own.ownResumeText, /Correctional/, "saved while the person chose to keep it");
  const kept = await recheck(f.store, { source: { recordChoice: "facility" } });
  assert.ok(kept.ok);
  assert.match((kept.evidence as { ownResumeText: string }).ownResumeText, /Correctional/);
  const off = await recheck(f.store, { source: { recordChoice: "off" } });
  assert.ok(off.ok);
  assert.doesNotMatch((off.evidence as { ownResumeText: string }).ownResumeText + (off.evidence as { ownWords: string }).ownWords, /Correctional/);
  assert.match((off.evidence as { ownResumeText: string }).ownResumeText, /Corner Diner/);
});

test("the Forge-assisted mark survives a recheck: unchanged jobs get no new 'Is this job right?' card", async () => {
  const { f } = await account({ assisted: true });
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.equal(r.grounding.forgeAssisted, true);
  assert.equal(viewOf(r).openItems.filter((i) => i.kind === "job_confirm").length, 0);
  assert.equal(jobHeaderLines(PAGE).length, 2);
});

test("the mark is never taken from a request, never added to a build that did not have it, and a changed job still asks", async () => {
  const plain = await account();
  const r1 = await recheck(plain.f.store, { grounding: { forgeAssisted: true }, forgeAssisted: true });
  assert.ok(r1.ok);
  assert.equal(r1.grounding.forgeAssisted, undefined);
  const { f } = await account({ assisted: true });
  const changed = PAGE.replace("3/2018 - 7/2021", "3/2016 - 7/2021");
  const r2 = await recheckDocs({ kind: "finish", documents: { resume: changed, letter: "" }, runId: "run-1", source: {} }, UID, deps(f.store));
  assert.ok(r2.ok);
  const ev = r2.evidence as { ownWords: string; ownResumeText: string };
  const v = buildFinishView({ resumeText: changed, ownWords: ev.ownWords, ownResumeText: ev.ownResumeText, defendAnswers: [], written: r2.written, grounding: r2.grounding });
  assert.ok(v.openItems.length > 0, "a changed date is still asked about");
});

test("a save after the recheck is accepted as verified with the recovered source, and its list has not grown", async () => {
  const { f, own } = await account({ assisted: true });
  const r = await recheck(f.store);
  assert.ok(r.ok);
  const ev = r.evidence as { ownWords: string; ownResumeText: string; credentialsAnswer: string; credentialRows: unknown[] };
  const meta = readReceipt(r.receipt);
  // What the page sends on its next save: the checked documents, the new receipt, the evidence the check returned.
  const c = cleanRevisionInput(
    { resumeText: PAGE, coverLetterText: "", written: r.written, grounding: r.grounding, runId: "run-1", ...ev, writerReceipt: r.receipt },
    { receipt: { userId: UID, runId: "run-1", newestNonce: meta?.n }, serverSource: null as never }
  );
  assert.ok(c.ok, JSON.stringify(c));
  assert.equal(c.input.evidence.writerVerified, true);
  assert.equal(c.input.evidence.ownResumeText, own.ownResumeText);
  const first = f.revs[0];
  const saved = computeRevision(c.input);
  assert.ok(saved.openItems.length <= (first.open_items as unknown[]).length, `${saved.openItems.length} after, ${(first.open_items as unknown[]).length} before`);
});
