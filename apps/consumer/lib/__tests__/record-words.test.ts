import { test } from "node:test";
import assert from "node:assert/strict";
import { hasRecordWord, isRecordSensitive, isJusticeProfessionTitle, isRecordSensitiveTitle, shieldDots, unshieldDots } from "../record-words";
import { toEmployerFacingProjection, formatResumeDownload } from "../../components/resume/resumeModel";
import { profileToResume } from "../../components/resume/resumeParsers";
import { withholdRecordLines } from "../record-lines";

// Every name, employer and number in this file is invented.

test("true record lines are still caught", () => {
  for (const s of [
    "Kitchen Worker, Waupun Correctional Institution, 2010 - 2012",
    "Janitor | Milwaukee County Jail",
    "Groundskeeper | Federal Penitentiary Camp",
    "Sewing Machine Operator | Badger State Industries, inmate work program",
    "While incarcerated, I completed a welding certificate.",
    "I was convicted of a felony in 2014.",
    "On parole until 2027.",
    "On probation through next spring.",
    "Imprisoned from 2011 to 2015.",
    "Served 4 years in corrections.",
    "Served 4 years in Waupun.",
    "Wisconsin Department of Corrections",
    "Dept. of Correction",
    "Milwaukee House of Correction",
    "Montana Corrections Enterprises",
    "Lake County Juvenile Detention",
    "Held in detention for 8 months.",
    "State Reformatory vocational shop",
    "Reentry program graduate",
    "Justice-impacted speaker",
    "Since my release in November I have worked two jobs.",
    "Released from custody in 2021.",
  ]) assert.equal(isRecordSensitive(s), true, s);
});

test("ordinary words built on the same stems pass", () => {
  for (const s of [
    "Probate Paralegal",
    "Drafted probate petitions and inventories for 40 estates a year.",
    "Completed the 90-day probationary period with zero safety incidents.",
    "Made corrections to ledgers and reconciled 12 accounts every month.",
    "Logged correction of errors on 300 work orders.",
    "Taught posture correction exercises to 15 patients a day.",
    "Supervised after-school detention twice a week.",
    "Designed stormwater detention basins for 9 subdivisions.",
    "Ran jailbreak detection tests on 14 apps.",
    "Organized the yearly remembrance for prisoners of war and the missing.",
    "Diploma, Waupun Area High School, 2009",
    "Waupun Memorial Hospital",
    "412 Maple Street, Waupun, WI 53963",
    "Lifelong Waupun resident with 10 years in municipal public works.",
    "Issued a press release every quarter.",
    "Released a new product line in 2022.",
  ]) assert.equal(isRecordSensitive(s), false, s);
  assert.equal(hasRecordWord("Passed my probationary period early."), false);
});

test("a justice-field profession is a title that stays; an inside assignment is not", () => {
  for (const t of ["Probation Officer", "Parole Agent", "Correctional Officer", "Reentry Case Manager", "Jail Chaplain", "Director of Reentry Services", "Justice-Involved Youth Program Coordinator"]) {
    assert.equal(isJusticeProfessionTitle(t), true, t);
    assert.equal(isRecordSensitiveTitle(t), false, t);
  }
  for (const t of ["Inmate Tutor", "Prison Kitchen Worker", "Jail Trustee", "Prison Librarian", "Reentry Program Participant", "Incarcerated Firefighter Crew Manager", "Parolee Mentor Coordinator", "Kitchen Lead, County Jail"]) {
    assert.equal(isRecordSensitiveTitle(t), true, t);
  }
  // not a record word at all: untouched either way
  assert.equal(isRecordSensitiveTitle("Line Cook"), false);
});

const doc = (experience: any[], extra: Record<string, unknown> = {}) => ({
  version: 3, contact: { name: "Dana Example", phone: "555-0100" }, summary: "", experience, education: [], skills: [], contentBlocks: [], ...extra,
}) as any;

test("the download keeps a justice-field job and an ordinary job in a prison town", () => {
  const out = formatResumeDownload(doc([
    { title: "Probate Paralegal", company: "Hartwell Law Office", startDate: "2018", endDate: "2022", bullets: ["Filed estate documents with the county court.", "Passed my probationary period early."] },
    { title: "Reentry Case Manager", company: "Northside Community Partners", startDate: "2022", endDate: "Present", bullets: ["Carried a caseload of 40 people.", "Wrote grant reports."] },
    { title: "Cashier", company: "Waupun Family Foods", startDate: "2015", endDate: "2018", bullets: ["Ran a register."] },
  ], { education: [{ credential: "Diploma", institution: "Waupun Area High School" }], skills: ["Probate filings", "Scheduling"] }));
  for (const s of ["Probate Paralegal", "Hartwell Law Office", "Passed my probationary period early.", "Reentry Case Manager", "Northside Community Partners", "Carried a caseload of 40 people.", "Waupun Family Foods", "Waupun Area High School", "Probate filings"]) assert.ok(out.includes(s), s);
});

test("the download still takes a facility off an inside job by default", () => {
  const p = toEmployerFacingProjection(doc([
    { title: "Kitchen Worker", company: "Waupun Correctional Institution", startDate: "2010", endDate: "2012", bullets: ["Cooked for 900 people a day.", "While incarcerated, I earned a food safety certificate."] },
    { title: "Inmate Tutor", company: "Oshkosh Correctional Institution", startDate: "2012", endDate: "2014", bullets: ["Tutored 12 inmates for the GED."] },
  ], { education: [{ credential: "GED", institution: "Waupun Correctional Institution" }], skills: ["Inmate grievance clerk", "Knife skills"] }));
  assert.equal(p.experience[0].company, "");
  assert.deepEqual(p.experience[0].bullets, ["Cooked for 900 people a day."]);
  assert.equal(p.experience[1].title, "");
  assert.equal(p.experience[1].company, "");
  assert.deepEqual(p.experience[1].bullets, []);
  assert.equal(p.education.length, 0);
  assert.deepEqual(p.skills, ["Knife skills"]);
  const out = formatResumeDownload(p);
  assert.ok(!/correctional|inmate|incarcerated/i.test(out), out);
});

test("a profession title does not carry a facility employer or a record line through", () => {
  const p = toEmployerFacingProjection(doc([
    { title: "Reentry Peer Specialist", company: "Fox Lake Correctional Institution", startDate: "2019", endDate: "2021", bullets: ["Mentored 30 fellow inmates.", "Led a weekly group of 12."] },
  ]));
  assert.equal(p.experience[0].title, "Reentry Peer Specialist");
  assert.equal(p.experience[0].company, "");
  assert.deepEqual(p.experience[0].bullets, ["Led a weekly group of 12."]);
});

test("intake keeps ordinary lines and still takes a facility off", () => {
  const r: any = profileToResume({
    full_name: "Dana Example",
    work_history: [
      { title: "Certified Nursing Assistant", company: "Waupun Memorial Hospital", start_date: "2016", end_date: "2020", bullets: ["Completed the probationary period early.", "Cared for 14 residents a shift."] },
      { title: "Reentry Case Manager", company: "Northside Community Partners", start_date: "2020", end_date: "2023", bullets: ["Carried a caseload of 40 people."] },
      { title: "Laundry Worker", company: "Stanley Correctional Institution", start_date: "2012", end_date: "2015", bullets: ["Ran 30 loads a day."] },
    ],
    education: [{ institution: "Waupun Area High School", credential: "Diploma", year: "2009" }],
    skills_mentioned: ["Probate filings"],
  });
  assert.equal(r.experience[0].company, "Waupun Memorial Hospital");
  assert.deepEqual(r.experience[0].bullets, ["Completed the probationary period early.", "Cared for 14 residents a shift."]);
  assert.equal(r.experience[1].title, "Reentry Case Manager");
  assert.equal(r.experience[2].company, "");
  assert.equal(r.experience[2].title, "Laundry Worker");
  assert.equal(r.education[0].institution, "Waupun Area High School");
  assert.ok(r.skills.includes("Probate filings"));
});

test("shielded periods: the visible filter no longer leaves a fragment at an abbreviation", () => {
  assert.equal(unshieldDots(shieldDots("St. Luke's scored 3.8 of 4.")), "St. Luke's scored 3.8 of 4.");
  const { kept, withheld } = withholdRecordLines("Outreach Worker | Harbor Clinic | 2019 - 2023\n- Partnered with St. Luke's reentry clinic on 40 referrals a year.\n- Ran the front desk.", false);
  assert.ok(!kept.includes("Partnered with St"), kept);
  assert.ok(kept.includes("Ran the front desk."), kept);
  assert.equal(withheld.length, 1);
});

test("the visible filter now holds back a penitentiary entry", () => {
  const { kept, withheld } = withholdRecordLines("Groundskeeper | Federal Penitentiary Camp | 2014 - 2016\n- Mowed 40 acres.", false);
  assert.equal(kept, "");
  assert.equal(withheld.length, 1);
});
