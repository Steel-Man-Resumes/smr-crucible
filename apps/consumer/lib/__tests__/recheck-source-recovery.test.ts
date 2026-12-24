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
async function account(opts: { profile?: string; assisted?: boolean; runId?: string; receiptRun?: string; upload?: string; recordChoice?: string; verified?: boolean } = {}) {
  const runId = opts.runId ?? "run-1";
  const f = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }], opts.profile);
  const own = writerSourceFrom({ resumeText: opts.upload ?? UPLOAD, recordChoice: opts.recordChoice });
  const grounding = withRewording({ ...BASE, ...(opts.assisted ? { forgeAssisted: true } : {}) }, "given");
  // `built`: the choice the receipt names (the writer stamps the one it built under).
  const save = async (source: typeof own, built: string | undefined = opts.recordChoice) => {
    const c = cleanRevisionInput(
      { resumeText: PAGE, coverLetterText: "", written: { resume: PAGE, letter: "" }, grounding, writerVerified: opts.verified !== false, runId, ...source,
        ...(opts.recordChoice ? { recordChoice: opts.recordChoice, keepInsideLines: opts.recordChoice === "facility" } : {}),
        writerReceipt: writerReceipt({ resume: PAGE, letter: "" }, grounding, { userId: UID, runId: opts.receiptRun ?? runId, source, nonce: `${++nonce}`.padStart(32, "0"), now: Date.now(), ...(built ? { choice: built as "off" } : {}) }) },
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

test("a recovered source is used only under the record choice it was saved under, and is used as stored", async () => {
  const inside = UPLOAD.replace("EDUCATION", "Kitchen Worker | Stateville Correctional Center | 2014 - 2017\nCooked for 900 people a day\n\nEDUCATION");
  for (const saved of ["facility", "state", "off"] as const) {
    const { f, own } = await account({ upload: inside, recordChoice: saved });
    for (const now of ["facility", "state", "off"] as const) {
      const r = await recheck(f.store, { source: { recordChoice: now, keepInsideLines: now === "facility" } });
      assert.ok(r.ok);
      const ev = r.evidence as { ownWords: string; ownResumeText: string; credentialsAnswer: string; credentialRows: unknown[] };
      if (now === saved) {
        // Exactly what a fresh source under this choice is: all four fields.
        assert.deepEqual(ev, writerSourceFrom({ resumeText: inside, recordChoice: now }), `${saved} -> ${now}`);
      } else {
        assert.deepEqual([ev.ownWords, ev.ownResumeText], ["", ""], `${saved} -> ${now}: words built for another choice are not reused`);
      }
    }
  }
});

test("a version whose receipt was signed for another run is never used, whatever run label the row carries", async () => {
  const { f } = await account({ assisted: true, receiptRun: "run-A" });
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.deepEqual([(r.evidence as { ownWords: string }).ownWords, (r.evidence as { ownResumeText: string }).ownResumeText], ["", ""]);
  assert.equal(r.grounding.forgeAssisted, undefined, "nor is its assisted mark");
  // Nor its documents or its kind: the check runs on what the page sent, under the strict rule.
  assert.equal(r.grounding.sourceKind, "unknown");
  assert.equal(r.grounding.rewordingA, undefined);
  const sent = PAGE.replace("Load outbound trucks", "Load and stage outbound trucks");
  const r2 = await recheckDocs({ kind: "finish", documents: { resume: sent, letter: "" }, runId: "run-1", source: {} }, UID, deps(f.store));
  assert.ok(r2.ok);
  assert.equal(r2.written.resume, sent, "the mislabeled row's documents are not the baseline");
});

test("a version whose stored words are not the words its receipt covers is never used", async () => {
  const { f } = await account();
  (f.revs[0].evidence as { ownResumeText: string }).ownResumeText = UPLOAD + "\nChief Executive Officer | Anything Inc | 2001 - 2020";
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.equal((r.evidence as { ownResumeText: string }).ownResumeText, "");
});

test("history that cannot be read: a retryable failure, nothing signed, no nonce recorded", async () => {
  const { f, save } = await account();
  await save({ ownWords: "", ownResumeText: "", credentialsAnswer: "", credentialRows: [] });
  const recorded: string[] = [];
  const broken: RevisionStore = { ...f.store, listRevisions: async () => { throw new Error("down"); } };
  const r = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, { ...deps(broken), record: async (_u: string, _r: string, n: string) => { recorded.push(n); } } as never);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.status, 503);
  assert.deepEqual(recorded, []);
  // History read fine and genuinely holding nothing usable is a different outcome: the strict check, as before.
  const none = await account({ runId: "run-other" });
  const r2 = await recheck(none.f.store);
  assert.ok(r2.ok);
});

test("when the newest version qualifies under 'off', the history is not read at all", async () => {
  const { f } = await account();
  let reads = 0;
  const counting: RevisionStore = { ...f.store, listRevisions: async (u, id) => { reads++; return f.store.listRevisions!(u, id); } };
  const r = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, deps(counting));
  assert.ok(r.ok);
  assert.equal(reads, 0);
});

test("a profile holding a goal and no resume does not hide the run's saved resume", async () => {
  const { f, own } = await account();
  const goalOnly: RevisionStore = { ...f.store, serverSource: async () => writerSourceFrom({ goalNarrative: "I want steady warehouse work close to home." }) };
  const r = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, deps(goalOnly));
  assert.ok(r.ok);
  assert.equal((r.evidence as { ownResumeText: string }).ownResumeText, own.ownResumeText);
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
  assert.equal(v.openItems.filter((i) => i.kind === "job_changed" && /Corner Diner/.test(i.line ?? "")).length, 1, "the edited job is asked about as changed");
  assert.equal(v.openItems.filter((i) => i.kind === "job_confirm").length, 0, "the unchanged job next to it still gets no routine card");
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

test("through the real save: recheck, save, read back. Verified, same words, an earlier answer kept, no item that was not there before", async () => {
  const { saveFinishRevision } = await import("../revision-save");
  const { inputFromRevision } = await import("../revision-status");
  const { f, own } = await account({ assisted: true });
  const firstItems = new Set((f.revs[0].open_items as unknown[]).map((i) => JSON.stringify(i)));
  const r = await recheck(f.store);
  assert.ok(r.ok);
  const answer = { line: "- Load outbound trucks", answer: "I loaded about 12 trucks a shift at Midstate.", kind: "defend" };
  const saved = await saveFinishRevision(UID, { resumeText: PAGE, coverLetterText: "", written: r.written, grounding: r.grounding, runId: "run-1", ...(r.evidence as object), writerReceipt: r.receipt, defendAnswers: [answer] }, { source: "forge_finish" }, f.store);
  assert.ok(saved.ok, JSON.stringify(saved));
  const row = f.revs.at(-1)!;
  const back = inputFromRevision(row)!;
  assert.ok(back);
  assert.equal(back.evidence.writerVerified, true);
  assert.equal(back.evidence.ownResumeText, own.ownResumeText);
  assert.equal(back.evidence.ownWords, own.ownWords);
  assert.equal(back.defendAnswers.length, 1);
  const added = (row.open_items as unknown[]).map((i) => JSON.stringify(i)).filter((i) => !firstItems.has(i));
  assert.deepEqual(added, [], "no question appears that the first list did not have");
  // And the saved version is itself a source the next recheck can stand on.
  const again = await recheck(f.store);
  assert.ok(again.ok);
  assert.equal((again.evidence as { ownResumeText: string }).ownResumeText, own.ownResumeText);
});

// ---- Independent review X11 ----

const INSIDE = UPLOAD.replace("EDUCATION", "Kitchen Worker | Stateville Correctional Center | 2014 - 2017\nCooked for 900 people a day\n\nEDUCATION");

test("X11: words built under 'keep the facility' and saved with an 'off' label (through the real save) are not recovered for an off check", async () => {
  const { saveFinishRevision } = await import("../revision-save");
  const f = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }]);
  const own = writerSourceFrom({ resumeText: INSIDE, recordChoice: "facility" });
  assert.match(own.ownResumeText, /Correctional/);
  const grounding = withRewording(BASE, "given");
  const receipt = writerReceipt({ resume: PAGE, letter: "" }, grounding, { userId: UID, runId: "run-1", source: own, nonce: `${++nonce}`.padStart(32, "0"), now: Date.now() });
  // The page says "off"; the signed words were built under "facility".
  const saved = await saveFinishRevision(UID, { resumeText: PAGE, coverLetterText: "", written: { resume: PAGE, letter: "" }, grounding, runId: "run-1", ...own, recordChoice: "off", keepInsideLines: false, writerReceipt: receipt }, { source: "forge_finish" }, f.store);
  assert.ok(saved.ok, JSON.stringify(saved));
  const ev = f.revs.at(-1)!.evidence as { writerVerified: boolean; recordChoice?: string; ownResumeText: string };
  assert.equal(ev.writerVerified, true);
  assert.equal(ev.recordChoice, "off");
  assert.match(ev.ownResumeText, /Correctional/, "the row really is mislabeled");
  const off = await recheck(f.store, { source: { recordChoice: "off" } });
  assert.ok(off.ok);
  assert.doesNotMatch(JSON.stringify(off.evidence), /Correctional|Stateville/);
  assert.equal((off.evidence as { ownResumeText: string }).ownResumeText, "");
});

test("X11: a goal-only profile and unreadable history: 503, nothing signed, no nonce", async () => {
  const { f, save } = await account();
  await save({ ownWords: "", ownResumeText: "", credentialsAnswer: "", credentialRows: [] });
  const recorded: string[] = [];
  const broken: RevisionStore = { ...f.store, serverSource: async () => writerSourceFrom({ goalNarrative: "I want steady warehouse work close to home." }), listRevisions: async () => { throw new Error("down"); } };
  const r = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, { ...deps(broken), record: async (_u: string, _r: string, n: string) => { recorded.push(n); } } as never);
  assert.equal(!r.ok && r.status, 503);
  assert.deepEqual(recorded, []);
});

test("X11: a newer version carrying only a goal does not stop the search before the older one with the resume", async () => {
  const { f, own, save } = await account();
  await save(writerSourceFrom({ goalNarrative: "I want steady warehouse work close to home." }));
  assert.equal((f.revs.at(-1)!.evidence as { ownResumeText: string }).ownResumeText, "");
  const r = await recheck(f.store);
  assert.ok(r.ok);
  assert.equal((r.evidence as { ownResumeText: string }).ownResumeText, own.ownResumeText);
});

test("X11: a history read cut short at the cap is inconclusive, never 'nothing there' (the adapter throws, the recheck answers 503)", async () => {
  // The production adapter needs a database; its rule is pinned in source, the recheck's reaction is run.
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const src = readFileSync(join(__dirname, "..", "revision-save.ts"), "utf8");
  assert.match(src, /const rows = await core\.exportRevisions\(userId, REVISION_HISTORY_CAP\);\s+if \(rows\.length >= REVISION_HISTORY_CAP\) throw/);
  const { f, save } = await account();
  await save({ ownWords: "", ownResumeText: "", credentialsAnswer: "", credentialRows: [] });
  const capped: RevisionStore = { ...f.store, listRevisions: async () => { throw new Error("revision history is longer than one read"); } };
  const r = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, deps(capped));
  assert.equal(!r.ok && r.status, 503);
});

// ---- Independent review X13 ----

const ILLINOIS = UPLOAD.replace("EDUCATION", "Kitchen Worker | Stateville Correctional Center, Joliet, IL | 2014 - 2017\nCooked for 900 people a day\n\nEDUCATION");

test("X13: state-built words under a facility label, and facility-built words under a state label, are not recovered (through the real save)", async () => {
  const { saveFinishRevision } = await import("../revision-save");
  const fresh = { state: writerSourceFrom({ resumeText: ILLINOIS, recordChoice: "state" }), facility: writerSourceFrom({ resumeText: ILLINOIS, recordChoice: "facility" }) };
  assert.notEqual(fresh.state.ownWords, fresh.facility.ownWords, "the two choices really build different words");
  assert.match(fresh.state.ownWords, /State of Illinois/);
  for (const [built, label] of [["state", "facility"], ["facility", "state"]] as const) {
    const f = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }]);
    const grounding = withRewording(BASE, "given");
    const receipt = writerReceipt({ resume: PAGE, letter: "" }, grounding, { userId: UID, runId: "run-1", source: fresh[built], nonce: `${++nonce}`.padStart(32, "0"), now: Date.now() });
    const saved = await saveFinishRevision(UID, { resumeText: PAGE, coverLetterText: "", written: { resume: PAGE, letter: "" }, grounding, runId: "run-1", ...fresh[built], recordChoice: label, keepInsideLines: label === "facility", writerReceipt: receipt }, { source: "forge_finish" }, f.store);
    assert.ok(saved.ok, JSON.stringify(saved));
    assert.equal((f.revs.at(-1)!.evidence as { writerVerified: boolean }).writerVerified, true);
    const wrong = await recheck(f.store, { source: { recordChoice: label, keepInsideLines: label === "facility" } });
    assert.ok(wrong.ok);
    assert.deepEqual([(wrong.evidence as { ownWords: string }).ownWords, (wrong.evidence as { ownResumeText: string }).ownResumeText], ["", ""], `${built} words, ${label} check`);
    // The row's label and its words disagree, so it is not used under the other choice either:
    // a row is trusted only when label, words and receipt all agree.
    const other = await recheck(f.store, { source: { recordChoice: built, keepInsideLines: built === "facility" } });
    assert.ok(other.ok);
    assert.equal((other.evidence as { ownResumeText: string }).ownResumeText, "");
    // An honestly labelled row of the same words is the fresh source, all four fields.
    const honest = await account({ upload: ILLINOIS, recordChoice: built });
    const right = await recheck(honest.f.store, { source: { recordChoice: built, keepInsideLines: built === "facility" } });
    assert.ok(right.ok);
    assert.deepEqual(right.evidence, fresh[built], `${built} words, ${built} label, ${built} check`);
  }
});

test("X13: under a choice that keeps record lines, a shorter held-back version does not hide the fuller one", async () => {
  const { f, save } = await account({ upload: ILLINOIS, recordChoice: "facility" });
  const full = writerSourceFrom({ resumeText: ILLINOIS, recordChoice: "facility" });
  await save(writerSourceFrom({ resumeText: ILLINOIS, recordChoice: "off" }), "off"); // newer, shorter, saved under the fixture's facility label
  const r = await recheck(f.store, { source: { recordChoice: "facility", keepInsideLines: true } });
  assert.ok(r.ok);
  assert.equal((r.evidence as { ownResumeText: string }).ownResumeText, full.ownResumeText);
});

test("X13: no version found while the version table cannot be read is a retry, not 'nothing there'", async () => {
  const empty = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }]);
  const recorded: string[] = [];
  const rec = { record: async (_u: string, _r: string, n: string) => { recorded.push(n); } };
  for (const readable of [async () => false, async () => { throw new Error("down"); }]) {
    const r = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, { ...deps({ ...empty.store, historyReadable: readable as never }), ...rec } as never);
    assert.equal(!r.ok && r.status, 503);
  }
  assert.deepEqual(recorded, []);
  // The table reads fine and there is simply no version yet: the strict check, as before.
  const ok = await recheckDocs({ kind: "finish", documents: { resume: PAGE, letter: "" }, runId: "run-1", source: {} }, UID, deps({ ...empty.store, historyReadable: async () => true }));
  assert.ok(ok.ok);
});

// X15: the only saved version was built while record lines were held back, and
// its row says "facility" or "state". Nothing in the shortened words gives that
// away, so the receipt has to.
const heldBackOnly = async (label: "facility" | "state", receiptChoice?: "off" | "state" | "facility", upload = ILLINOIS, built: "off" | "state" | "facility" = "off") => {
  const { saveFinishRevision } = await import("../revision-save");
  const f = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }]);
  const words = writerSourceFrom({ resumeText: upload, recordChoice: built });
  const grounding = withRewording(BASE, "given");
  const receipt = writerReceipt({ resume: PAGE, letter: "" }, grounding, { userId: UID, runId: "run-1", source: words, nonce: `${++nonce}`.padStart(32, "0"), now: Date.now(), ...(receiptChoice ? { choice: receiptChoice } : {}) });
  const saved = await saveFinishRevision(UID, { resumeText: PAGE, coverLetterText: "", written: { resume: PAGE, letter: "" }, grounding, runId: "run-1", ...words, recordChoice: label, keepInsideLines: label === "facility", writerReceipt: receipt }, { source: "forge_finish" }, f.store);
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.equal((f.revs.at(-1)!.evidence as { writerVerified: boolean }).writerVerified, true);
  const r = await recheck(f.store, { source: { recordChoice: label, keepInsideLines: label === "facility" } });
  assert.ok(r.ok);
  return { words, evidence: r.evidence as { ownWords: string; ownResumeText: string }, receipt: r.receipt as string };
};

test("X15: a single held-back version labelled facility or state is never returned as that choice's evidence (through the real save)", async () => {
  for (const label of ["facility", "state"] as const) {
    // an older receipt (names no choice), and a new one that says "off"
    for (const receiptChoice of [undefined, "off"] as const) {
      const { words, evidence } = await heldBackOnly(label, receiptChoice);
      assert.doesNotMatch(words.ownResumeText, /Stateville/, "the fixture really is the shortened resume");
      assert.deepEqual([evidence.ownWords, evidence.ownResumeText], ["", ""], `${label} label, receipt ${receiptChoice ?? "without a choice"}`);
    }
  }
});

test("X15: a receipt that names this choice is used; an older one is used only when the resume still holds a record line", async () => {
  // No record line in the upload at all, receipt says facility: the fresh facility source.
  const named = await heldBackOnly("facility", "facility", UPLOAD, "facility");
  assert.deepEqual(named.evidence, writerSourceFrom({ resumeText: UPLOAD, recordChoice: "facility" }));
  // Same words, older receipt: held back or never there cannot be told apart, so not used.
  const old = await heldBackOnly("facility", undefined, UPLOAD, "facility");
  assert.equal(old.evidence.ownResumeText, "");
  // Older receipt, the facility line still in the resume: it cannot have been held back.
  const kept = await heldBackOnly("facility", undefined, ILLINOIS, "facility");
  assert.deepEqual(kept.evidence, writerSourceFrom({ resumeText: ILLINOIS, recordChoice: "facility" }));
});

test("X15: the receipt a recheck signs names the choice it checked under", async () => {
  for (const c of ["off", "state", "facility"] as const) {
    const { f } = await account({ upload: ILLINOIS, recordChoice: c });
    const r = await recheck(f.store, { source: { recordChoice: c, keepInsideLines: c === "facility" } });
    assert.ok(r.ok);
    assert.equal(readReceipt(r.receipt)?.rc, c);
  }
});

// Review X3 (2026-12-17): an older receipt (names no choice) is read with the record list it was issued under. The
// Presidio fix narrowed "presidio"; reading this older receipt with today's list dropped a source it used to recover.
const PRESIDIO = UPLOAD.replace("EDUCATION", "Help Desk Technician | Presidio Inc. | 2019 - 2021\nResolved 40 tickets a week\nTrained 5 new hires\n\nEDUCATION");

test("X3: an older receipt over a resume with a Presidio Inc. job is still recovered under facility", async () => {
  const old = await heldBackOnly("facility", undefined, PRESIDIO, "facility");
  assert.deepEqual(old.evidence, writerSourceFrom({ resumeText: PRESIDIO, recordChoice: "facility" }));
  // The control: a receipt that names the facility choice recovers it too.
  const named = await heldBackOnly("facility", "facility", PRESIDIO, "facility");
  assert.deepEqual(named.evidence, writerSourceFrom({ resumeText: PRESIDIO, recordChoice: "facility" }));
});

// Review X4 (2026-12-17): an older "state" source carries the stand-in block built with the facility list of its day.
// Here that list also named the Presidio Inc. job (California) beside the Stateville job (Illinois); today's names only
// Illinois. The recheck accepts either block under "state" and neither under any other choice.
const STATE_MIX = UPLOAD.replace("EDUCATION", "Help Desk Technician | Presidio Inc., San Francisco, CA | 2019 - 2021\nResolved 40 tickets a week\n\nKitchen Worker | Stateville Correctional Center, Joliet, IL | 2014 - 2017\nCooked for 900 people a day\n\nEDUCATION");

const savedWith = async (label: "state" | "facility", words: ReturnType<typeof writerSourceFrom>, receiptChoice?: "state" | "facility") => {
  const { saveFinishRevision } = await import("../revision-save");
  const f = fakeRevisionStore(UID, [{ id: FORGE, artifact_type: "resume", target_context: { source: "forge" }, content: resumeTextToDocument(PAGE) as never }]);
  const grounding = withRewording(BASE, "given");
  const receipt = writerReceipt({ resume: PAGE, letter: "" }, grounding, { userId: UID, runId: "run-1", source: words, nonce: `${++nonce}`.padStart(32, "0"), now: Date.now(), ...(receiptChoice ? { choice: receiptChoice } : {}) });
  const saved = await saveFinishRevision(UID, { resumeText: PAGE, coverLetterText: "", written: { resume: PAGE, letter: "" }, grounding, runId: "run-1", ...words, recordChoice: label, keepInsideLines: label === "facility", writerReceipt: receipt }, { source: "forge_finish" }, f.store);
  assert.ok(saved.ok, JSON.stringify(saved));
  const r = await recheck(f.store, { source: { recordChoice: label, keepInsideLines: label === "facility" } });
  assert.ok(r.ok);
  return r.evidence as { ownWords: string; ownResumeText: string };
};

test("X4: an older state source whose stand-in block was built with the list of its day is still recovered", async () => {
  const { recordChoiceWords } = await import("../record-choice");
  const today = recordChoiceWords(STATE_MIX, "state").trim();
  const before = recordChoiceWords(STATE_MIX, "state", { beforePresidioFix: true }).trim();
  assert.equal(today, "State of Illinois");
  assert.equal(before, "State of California\nState of Illinois");
  const fresh = writerSourceFrom({ resumeText: STATE_MIX, recordChoice: "state" });
  const older = { ...fresh, ownWords: fresh.ownWords.replace(`\n\n${today}`, `\n\n${before}`) };
  assert.notEqual(older.ownWords, fresh.ownWords, "the fixture really carries the older block");
  // Older receipt (names no choice) and one that names state: both recover the older words exactly.
  for (const receiptChoice of [undefined, "state"] as const) {
    assert.deepEqual(await savedWith("state", older, receiptChoice), older, `older block, receipt ${receiptChoice ?? "without a choice"}`);
  }
  // Today's block is recovered too.
  assert.deepEqual(await savedWith("state", fresh, "state"), fresh);
});

test("X4: a state-built source (either block) is never recovered under facility", async () => {
  const { recordChoiceWords } = await import("../record-choice");
  const fresh = writerSourceFrom({ resumeText: STATE_MIX, recordChoice: "state" });
  const older = { ...fresh, ownWords: fresh.ownWords.replace(`\n\n${recordChoiceWords(STATE_MIX, "state").trim()}`, `\n\n${recordChoiceWords(STATE_MIX, "state", { beforePresidioFix: true }).trim()}`) };
  for (const words of [fresh, older]) {
    const ev = await savedWith("facility", words);
    assert.notEqual(ev.ownWords, words.ownWords);
  }
});

// Review X5 (2026-12-17): a NEW state source whose only facility match under the old list was the Presidio Inc. job.
// Today's writer saves it with no stand-in block (correct); the recheck must accept that, not demand the old block.
const PRESIDIO_TX = UPLOAD.replace("EDUCATION", "Help Desk Technician | Presidio Inc., Austin, TX | 2019 - 2021\nResolved 40 tickets a week\n\nEDUCATION");

test("X5: a new state source with only a Presidio Inc. job (no stand-in today) is recovered", async () => {
  const { recordChoiceWords } = await import("../record-choice");
  assert.equal(recordChoiceWords(PRESIDIO_TX, "state").trim(), "");
  assert.equal(recordChoiceWords(PRESIDIO_TX, "state", { beforePresidioFix: true }).trim(), "State of Texas");
  const fresh = writerSourceFrom({ resumeText: PRESIDIO_TX, recordChoice: "state" });
  assert.doesNotMatch(fresh.ownWords, /State of Texas/);
  for (const receiptChoice of ["state", undefined] as const) {
    assert.deepEqual(await savedWith("state", fresh, receiptChoice), fresh, `receipt ${receiptChoice ?? "without a choice"}`);
  }
  // The older version of the same source (built with the old list) is recovered too.
  const older = { ...fresh, ownWords: fresh.ownWords.replace(PRESIDIO_TX.trim(), `${PRESIDIO_TX.trim()}\n\nState of Texas`) };
  assert.match(older.ownWords, /State of Texas/);
  assert.deepEqual(await savedWith("state", older), older);
  // And the older state block never passes under facility.
  assert.notEqual((await savedWith("facility", older)).ownWords, older.ownWords);
});
