import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withholdRecordLines } from "../record-lines";
import { baseResumeSource, editorDecision, editorWouldDropRecord, heldLanesSource, placeContactBlock, REPLACED_INPUT_CLEAR } from "../record-editor-gate";
import { applyFirstFix, pickFirstFix } from "../first-fix";
import { persistForgeSession, type PersistDeps } from "../forge-persist";

// F13 stopgap: a résumé with a job that "leave it off the page" would hold back skips the job editor. Fictional
// people and employers only.

const HELD = `Applicant Name
Springfield, IL

EXPERIENCE
Warehouse Associate
Midway Supply | 2017 to 2019
- Loaded trucks
- Kept inventory counts

Cook
County Jail | 2014 to 2017
- Prepared meals for 300 people a day
- Passed every kitchen inspection

EDUCATION
GED, 2012`;
const CONTROL_1 = "Sample Person\nSpringfield, IL\n\nEXPERIENCE\nWarehouse Associate\nMidway Supply | 2017 to 2019\n- Loaded trucks\n- Kept inventory counts";
const CONTROL_2 = "Sample Person\nSpringfield, IL\n\nEXPERIENCE\nMidway Supply | 2017 to 2019\nShift Lead\n- Scheduled the evening crew\n- Trained new hires";
const SPANISH = "Nombre Apellido\n\nCajero\nTienda Sol | 2018 a 2020\n- Cobré en caja\n\nCocinero\nPenal Estatal | 2014 a 2017\n- Preparé comidas";
const SENTENCE_ONLY = "Applicant Name\n\nCase Aide\nNorth Clinic | 2019 to 2022\n- Answered phones\n- Coordinated referrals with probation officers";

const src = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8");

test("a held JOB skips the editor; a held sentence under a kept job does not", () => {
  assert.equal(editorWouldDropRecord(HELD), true);
  assert.equal(editorWouldDropRecord(SPANISH), true);
  assert.equal(editorWouldDropRecord(CONTROL_1), false);
  assert.equal(editorWouldDropRecord(CONTROL_2), false);
  assert.equal(editorWouldDropRecord(""), false);
  assert.equal(editorWouldDropRecord(undefined), false);
  // The probation sentence is withheld, but the dated job stays, so the editor is still offered.
  const r = withholdRecordLines(SENTENCE_ONLY, false);
  assert.ok(r.withheld.length > 0);
  assert.equal(r.heldEntries, 0);
  assert.equal(editorWouldDropRecord(SENTENCE_ONLY), false);
  assert.equal(editorDecision(HELD), "continue");
  assert.equal(editorDecision(CONTROL_1), "editor");
});

test("heldEntries counts whole held entries and changes nothing else the filter returns", () => {
  assert.equal(withholdRecordLines(HELD, false).heldEntries, 1);
  const two = `${HELD}\n\nPorter\nState Correctional Institution | 2012 to 2014\n- Cleaned`;
  assert.equal(withholdRecordLines(two, false).heldEntries, 2);
  assert.equal(withholdRecordLines(HELD, true).heldEntries, 0);
  const r = withholdRecordLines(HELD, false);
  assert.deepEqual(Object.keys(r).sort(), ["heldEntries", "kept", "withheld"]);
  assert.ok(!/Prepared meals|kitchen/.test(r.kept));
});

test("typed contact goes above the work history, never inside it (X32-1)", () => {
  const upload = "County Jail | 2014 to 2017\nPrepared meals.";
  const out = placeContactBlock(upload, ["555-010-2019", "worker@example.test"]);
  assert.equal(out, "555-010-2019 | worker@example.test\nCounty Jail | 2014 to 2017\nPrepared meals.");
  const r = withholdRecordLines(out, false);
  assert.equal(r.heldEntries, 1);
  assert.ok(!r.kept.includes("Prepared meals"), r.kept);
  assert.ok(r.kept.includes("555-010-2019"), r.kept);
  assert.ok(out.includes("Prepared meals.") && out.includes("County Jail | 2014 to 2017"));
});

test("placement: under a KNOWN name line, otherwise at the very top (X34-2)", () => {
  // A heading first, no known name: the contact goes on top, not between the heading and the title.
  const heading = "WORK HISTORY\nCook\nCounty Jail | 2014 to 2017\n- Prepared meals";
  assert.equal(placeContactBlock(heading, ["a@example.test"]), `a@example.test\n${heading}`);
  // A real name directly above a dated header: under the name when the name is known.
  const named = "Applicant Name\nCounty Jail | 2014 to 2017\n- Prepared meals";
  const out = placeContactBlock(named, ["555-010-2019"], "Applicant Name");
  assert.equal(out, "Applicant Name\n555-010-2019\nCounty Jail | 2014 to 2017\n- Prepared meals");
  const r = withholdRecordLines(out, false);
  assert.equal(r.heldEntries, 1);
  assert.ok(!r.kept.includes("Prepared meals"), r.kept);
  // A known name that is not its own line: top.
  assert.ok(placeContactBlock(named, ["555-010-2019"], "Someone Else").startsWith("555-010-2019\n"));
  // X35-1: the known name appearing INSIDE a held entry is not used: the contact goes on top and the duty stays held.
  const inside = "County Jail | 2014 to 2017\nApplicant Name\nPrepared meals.";
  const top = placeContactBlock(inside, ["555-010-2019"], "Applicant Name");
  assert.equal(top, `555-010-2019\n${inside}`);
  const held = withholdRecordLines(top, false);
  assert.ok(held.kept.includes("555-010-2019"), held.kept);
  assert.ok(!held.kept.includes("Prepared meals"), held.kept);
  assert.equal(held.heldEntries, 1);
  // X36-1: the parser labels the held first-line header as the name: the contact still goes on top.
  const parsedAsName = placeContactBlock("County Jail | 2014 to 2017\nPrepared meals.", ["555-010-2019"], "County Jail | 2014 to 2017");
  assert.equal(parsedAsName, "555-010-2019\nCounty Jail | 2014 to 2017\nPrepared meals.");
  const r2 = withholdRecordLines(parsedAsName, false);
  assert.ok(r2.kept.includes("555-010-2019") && !r2.kept.includes("Prepared meals"), r2.kept);
  assert.equal(r2.heldEntries, 1);
});

test("duplicates are whole values: a reference's address does not hide the applicant's (X34-2)", () => {
  const withRef = `${HELD}\n\nREFERENCES\nReference: coworker@example.test`;
  const out = placeContactBlock(withRef, ["worker@example.test"], "Applicant Name");
  assert.ok(out.split("\n").includes("worker@example.test"), out);
  // The same email already there (any case) is not repeated; the same phone in another format is not repeated.
  assert.equal(placeContactBlock(`${HELD}\nWorker@Example.test`, ["worker@example.test"]), `${HELD}\nWorker@Example.test`);
  assert.equal(placeContactBlock(`${HELD}\n(555) 010-2019`, ["555-010-2019"]), `${HELD}\n(555) 010-2019`);
  // A labelled address ("Email:worker@...") is the same whole address.
  assert.equal(placeContactBlock(`${HELD}\nEmail:worker@example.test`, ["worker@example.test"]), `${HELD}\nEmail:worker@example.test`);
  // Repeats in the typed values are added once; blanks ignored; work history lines unchanged.
  const once = placeContactBlock(HELD, ["555-010-2019", "555-010-2019", "", null], "Applicant Name");
  assert.equal(once.split("555-010-2019").length - 1, 1);
  for (const line of HELD.split("\n")) assert.ok(once.split("\n").includes(line), line);
});

test("lanes: Build, Do more and the editor note's Continue keep a just-typed contact and never rewrite a held source (X34-1, B2)", () => {
  const page = "County Jail | 2014 to 2017\n- Prepared meals\n\nMidway Supply | 2017 to 2019\n- Loaded trucks";
  const fix = pickFirstFix(page);
  assert.equal(fix.kind, "add_contact", "the fixture asks for a contact");
  const validate = (typed: string) => applyFirstFix(page, fix, typed);
  const r = heldLanesSource(page, "555-010-2019", validate);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.text, `555-010-2019\n${page}`);
    assert.equal(withholdRecordLines(r.text, false).heldEntries, 1);
  }
  assert.deepEqual(heldLanesSource(page, "", validate), { ok: true, text: page });
  assert.equal(heldLanesSource(page, "not a contact", validate).ok, false);
  const first = src("components/forge/lanes/FirstSave.tsx");
  // Every button reaches go(); with a held page each passes the typed contact.
  assert.match(first, /onAction=\{\(\) => void go\(needsContact \? typed : null, onBuild\)\}/);
  assert.match(first, /onClick=\{\(\) => void go\(held && needsContact \? typed : null, onDoMore\)\}/);
  assert.match(first, /onClick=\{\(\) => void go\(needsContact \? typed : null, onBuild\)\}/);
  assert.match(first, /if \(held\) \{\s*const r = heldLanesSource\(/);
  assert.match(first, /onClick=\{\(\) => \(held \? openHeldNote\(\) : onEditor\(text\)\)\}/);
  // X35-2: opening the note checks and saves the typed contact with the text at once; the note has its own Back.
  assert.match(first, /function openHeldNote\(\) \{\s*const r = heldLanesSource\(text, needsContact \? typed : null,[\s\S]*?updateSession\(\{ resumeText: r\.text, editorSkippedRun: String\(session\.startedAt \?\? ""\), lastPageVisited: "resume" \}\);\s*setHeldNote\(true\);/);
  assert.match(first, /onClick=\{\(\) => setHeldNote\(false\)\}/);
});

test("import: no text-derived base résumé for a held run; the structured doc and ordinary runs as before (A2)", () => {
  const doc = { formatVersion: 3, contact: { name: "Applicant Name" }, experience: [], education: [], skills: [] };
  assert.equal(baseResumeSource({ resumeText: HELD, forgeOutput: { narrative: {} } }), "none");
  assert.equal(baseResumeSource({ resumeText: SPANISH, forgeOutput: { narrative: {} } }), "none");
  assert.equal(baseResumeSource({ resumeText: CONTROL_1, forgeOutput: { narrative: {} } }), "text");
  assert.equal(baseResumeSource({ resumeText: CONTROL_1 }), "none");
  assert.equal(baseResumeSource({ resumeText: SENTENCE_ONLY, forgeOutput: { narrative: {} } }), "text");
  // A structured document the person built in the editor is used as before (the editor is only skipped when a job
  // would be held, and a replacement text clears any older document in the same write).
  assert.equal(baseResumeSource({ resumeText: HELD, resumeDoc: doc, forgeOutput: {} }), "doc");
  assert.equal(baseResumeSource({ resumeText: CONTROL_1, resumeDoc: { contact: {}, experience: [] }, forgeOutput: {} }), "text", "an unusable doc is not structured");
  const persist = src("lib/forge-persist.ts");
  // The guard wraps only the derived base; the explicit finish save after it is unchanged.
  assert.match(persist, /const baseSource = baseResumeSource\(body\);\s*if \(baseSource !== "none"\) \{/);
  assert.ok(persist.indexOf('if (baseSource !== "none")') < persist.indexOf("await d.saveFinishRevision("));
});

test("every replacement text write clears the replaced input's editor document, analysis, finish and parked letter (A1)", () => {
  assert.deepEqual(Object.keys(REPLACED_INPUT_CLEAR).sort(), ["editorSkippedRun", "forgeFinish", "forgeOutput", "laneParkedLetter", "resumeDoc"]);
  const page = src("app/(forge)/resume/page.tsx");
  // upload, guided, paste
  assert.equal((page.match(/\.\.\.REPLACED_INPUT_CLEAR/g) ?? []).length >= 4, true, "upload, guided, paste and the held Continue");
  assert.match(page, /resumeMethod: "upload",\s*\.\.\.REPLACED_INPUT_CLEAR/);
  assert.match(page, /resumeMethod: "guided",\s*lastPageVisited: "resume",\s*\.\.\.REPLACED_INPUT_CLEAR/);
  assert.match(page, /resumeMethod: "paste",\s*lastPageVisited: "resume",\s*\.\.\.REPLACED_INPUT_CLEAR/);
  assert.match(src("components/forge/lanes/IntakeExtras.tsx"), /resumeMethod: "paste", lastPageVisited: "resume", \.\.\.REPLACED_INPUT_CLEAR/);
  assert.match(src("components/forge/lanes/FirstSave.tsx"), /resumeText: text, lastPageVisited: "resume", \.\.\.REPLACED_INPUT_CLEAR/);
});

test("the page gates the editor, keeps upload contact fields mounted, and hides the saved editor for a held job", () => {
  const page = src("app/(forge)/resume/page.tsx");
  // The accepted source is saved at once, so Back or a reload keeps it; Back shows the populated saved page.
  assert.match(page, /const accepted = placeContactBlock\(text, typedContact \?\? \[\], seed\?\.name\);\s*updateSession\(\{ resumeText: accepted, \.\.\.REPLACED_INPUT_CLEAR, editorSkippedRun: String\(session\.startedAt \?\? ""\), lastPageVisited: "resume" \}\);\s*setHeldText\(accepted\);/);
  // A reload of that run (even with ?entry=upload) keeps the saved page; a new run still gets the shortcut.
  assert.match(page, /const accepted = !!session\.editorSkippedRun && session\.editorSkippedRun === String\(session\.startedAt \?\? ""\);\s*if \(\(entry === "upload" \|\| entry === "quick"\) && !accepted\) setActivePath\(entry\);/);
  assert.match(page, /setActivePath\(null\);\s*setReplacing\(false\);/);
  assert.match(page, /onBack=\{\(\) => \{\s*\/\/ Back shows the saved page[^\n]*\n\s*setHeldText\(null\);\s*setUploadSuccess\(false\);\s*setActivePath\(null\);/);
  assert.match(page, /\(phoneMissing \|\| emailMissing\) && \(/);
  assert.doesNotMatch(page, /\{!parsedPhone && \(|\{!parsedEmail && \(/);
  assert.match(page, /\[phoneMissing \? parsedPhone : "", emailMissing \? parsedEmail : ""\]/);
  assert.match(page, /session\.resumeDoc && editorDecision\(session\.resumeText\) === "editor" && \(/);
});



// ---- The import's store calls, with doubles (no database): X35-4 ----

function doubles(existing: Array<Record<string, unknown>> = [], hasRevision = false) {
  const calls: string[] = [];
  const deps: Partial<PersistDeps> = {
    saveForgeSession: (async () => { calls.push("saveForgeSession"); }) as never,
    listArtifacts: (async () => { calls.push("listArtifacts"); return existing; }) as never,
    createArtifact: (async () => { calls.push("createArtifact"); return { id: "new-base" }; }) as never,
    updateArtifact: (async () => { calls.push("updateArtifact"); return { status: "ok" }; }) as never,
    getLatestRevision: async () => { calls.push("getLatestRevision"); return hasRevision ? { id: "r1" } : null; },
    placeInFirstLane: (async () => { calls.push("placeInFirstLane"); }) as never,
    saveFinishRevision: (async () => { calls.push("saveFinishRevision"); return { ok: true, revision: { id: "rev-1" } }; }) as never,
    coreStore: (async () => ({})) as never,
  };
  return { calls, deps };
}
const UNVERSIONED_BASE = { id: "base-1", artifact_type: "resume", target_context: { source: "forge" }, content: {}, parent_artifact_id: null };
const ANALYSIS = { narrative: { summary: "Loaded trucks." }, strengths: [], skills: [] };

test("import, held run, empty account: no base résumé is created", async () => {
  const { calls, deps } = doubles([]);
  await persistForgeSession("user-1", { resumeText: HELD, forgeOutput: ANALYSIS, startedAt: "run-1" }, { deps });
  assert.ok(calls.includes("saveForgeSession"));
  assert.ok(!calls.includes("createArtifact") && !calls.includes("updateArtifact"), calls.join(","));
});

test("import, held run, existing unversioned base: the base is left exactly as it is", async () => {
  const { calls, deps } = doubles([UNVERSIONED_BASE], false);
  await persistForgeSession("user-1", { resumeText: HELD, forgeOutput: ANALYSIS, startedAt: "run-1" }, { deps });
  assert.ok(!calls.includes("updateArtifact") && !calls.includes("createArtifact"), calls.join(","));
});

test("import, held run with a signed finish: the explicit finish save still runs after the skipped base", async () => {
  const { calls, deps } = doubles([UNVERSIONED_BASE], false);
  const finish = { writerReceipt: "receipt", resumeText: "Applicant Name", laneId: null };
  const r = await persistForgeSession("user-1", { resumeText: HELD, forgeOutput: ANALYSIS, startedAt: "run-1", finish }, { deps });
  assert.ok(calls.includes("saveFinishRevision"), calls.join(","));
  assert.ok(!calls.includes("updateArtifact"));
  assert.deepEqual(r.revision, { id: "rev-1" });
});

test("import, ordinary run (nothing held): the base is created from the text as before", async () => {
  const { calls, deps } = doubles([]);
  await persistForgeSession("user-1", { resumeText: CONTROL_1, forgeOutput: ANALYSIS, startedAt: "run-1" }, { deps });
  assert.ok(calls.includes("createArtifact"), calls.join(","));
});

test("import: a read error on the existing base never rebuilds over it (the L2 rule still holds with doubles)", async () => {
  const { calls, deps } = doubles([UNVERSIONED_BASE], false);
  deps.getLatestRevision = async () => { calls.push("getLatestRevision"); throw new Error("read failed"); };
  await persistForgeSession("user-1", { resumeText: CONTROL_1, forgeOutput: ANALYSIS, startedAt: "run-1" }, { deps });
  assert.ok(calls.includes("getLatestRevision"));
  assert.ok(!calls.includes("updateArtifact") && !calls.includes("createArtifact"), calls.join(","));
});

test("Start: a deliberate Upload or Build with me clears the reload marker; a plain reload keeps it (X36-2)", () => {
  const start = src("app/(forge)/start/page.tsx");
  assert.match(start, /keepInRun\(task\);\s*\/\/[^\n]*\n[^\n]*\n\s*if \(entry\) updateSession\(\{ editorSkippedRun: undefined \}\);\s*router\.push\(entry && task === "resume" \? `\/resume\?entry=\$\{entry\}`/);
});
