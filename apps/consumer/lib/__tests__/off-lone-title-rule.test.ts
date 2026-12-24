import { test } from "node:test";
import assert from "node:assert/strict";
import { buildForgeResumePrompts, LONE_TITLE_RULE, WITHHOLD_RULE } from "../forge-resume-prompt";
import { coverLetterSystemPrompt, letterRecordRule } from "../cover-letter-prompt";

// Under "leave it off the page" a title standing alone is not evidence of a job. Prompt text only: an instruction to
// the writers, not a guarantee. Fictional people and employers only.

const RECORD_RULE_BEFORE =
  "- Do not raise a record, incarceration, supervision or any justice involvement in the letter, and never add or hint at it. That conversation is the person's to have in person. If the work history includes work done inside, you may describe the work itself (the duties and skills) without naming the facility.";
const WITHHOLD_BEFORE =
  "NEVER mention incarceration, criminal records, convictions, justice involvement, prison, jail, re-entry, parole, probation. Not even obliquely. Not even with growth framing. (Lines about this were held back from the source on purpose; the person has been told exactly which ones and can put them back.)";

const input = (recordChoice: "off" | "state" | "facility") => ({
  resumeText: "Applicant Name\n\nStocker\nMidway Supply | 2017 to 2019\n- Loaded trucks",
  narrative: { headline: "Warehouse worker", summary: "Loads trucks." },
  strengths: [{ title: "Loading", evidence: "Loaded trucks", source: "resume" }],
  skills: [{ name: "Loading", category: "work" }],
  goals: ["warehouse work"],
  recordChoice,
});

test("the rule keeps real titles on separate lines and targets, and does not say a job was taken off", () => {
  assert.match(LONE_TITLE_RULE, /including when the title and employer are on separate lines/);
  assert.match(LONE_TITLE_RULE, /Keep a stated career target as a target/);
  assert.doesNotMatch(LONE_TITLE_RULE, /taken off|left off|held back/i);
});

test("résumé writer: off gets the old rule plus the lone-title rule; state and facility do not get it", () => {
  assert.equal(WITHHOLD_RULE, `${WITHHOLD_BEFORE} ${LONE_TITLE_RULE}`);
  assert.ok(buildForgeResumePrompts(input("off") as never).system.includes(LONE_TITLE_RULE));
  for (const c of ["state", "facility"] as const) {
    assert.ok(!buildForgeResumePrompts(input(c) as never).system.includes(LONE_TITLE_RULE), c);
  }
  // The user message does not depend on the change.
  assert.equal(buildForgeResumePrompts(input("off") as never).user, buildForgeResumePrompts(input("state") as never).user);
});

test("letter: state and facility keep the record rule word for word", () => {
  for (const c of ["state", "facility"] as const) {
    assert.equal(letterRecordRule(c), RECORD_RULE_BEFORE, c);
    assert.ok(coverLetterSystemPrompt("CLOSE", c).includes(RECORD_RULE_BEFORE), c);
  }
  assert.equal(coverLetterSystemPrompt("CLOSE", "state"), coverLetterSystemPrompt("CLOSE", "facility"));
});

test("letter under off: both nondisclosure sentences stay, the inside-work sentence goes, the lone-title rule is added", () => {
  const off = coverLetterSystemPrompt("CLOSE", "off");
  assert.ok(off.includes("Do not raise a record, incarceration, supervision or any justice involvement in the letter, and never add or hint at it."));
  assert.ok(off.includes("That conversation is the person's to have in person."));
  assert.ok(!off.includes("If the work history includes work done inside"));
  assert.ok(off.includes(LONE_TITLE_RULE));
});

test("letter: nothing outside the record line differs between off and state", () => {
  const strip = (t: string) => t.split("\n").filter((l) => !l.startsWith("- Do not raise a record")).join("\n");
  assert.equal(strip(coverLetterSystemPrompt("CLOSE", "off")), strip(coverLetterSystemPrompt("CLOSE", "state")));
  assert.ok(coverLetterSystemPrompt("CLOSE", "off").includes("For THIS letter: CLOSE"));
});
