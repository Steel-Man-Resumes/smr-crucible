import { test } from "node:test";
import assert from "node:assert/strict";
import { hasInsideContext, hasRecordWord, isRecordSensitive, isJusticeProfessionTitle, isRecordSensitiveTitle, isRecordSensitiveTitleIn, shieldDots, unshieldDots } from "../record-words";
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
    "Served 4 years in correction.",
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
    "Trained new clerks in correction of billing errors.",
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
    { title: "Reentry Peer Specialist", company: "Fox Lake Correctional Institution", startDate: "2019", endDate: "2021", bullets: ["Mentored 30 people before release.", "Led a weekly group of 12."] },
  ]));
  assert.equal(p.experience[0].title, "Reentry Peer Specialist");
  assert.equal(p.experience[0].company, "");
  assert.deepEqual(p.experience[0].bullets, ["Led a weekly group of 12."]);
  // The same title with a line that shows the person was held: the title goes too (review round 3).
  const q = toEmployerFacingProjection(doc([
    { title: "Reentry Peer Specialist", company: "Fox Lake Correctional Institution", startDate: "2019", endDate: "2021", bullets: ["Mentored 30 fellow inmates.", "Led a weekly group of 12."] },
  ]));
  assert.equal(q.experience[0].title, "");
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

// Review X23: the visible filter keeps the word list every saved receipt was issued under.
// A page that list already cleaned must come back untouched, or the signed-in recheck
// reads a shortened saved page as a full one. New words wait for a recheck that knows
// a receipt's age.
test("review X23: the visible filter cuts nothing more from a page it already cleaned", () => {
  for (const saved of ["Worked weekends.\nI was imprisoned.", "Groundskeeper | Federal Penitentiary Camp | 2014 - 2016\n- Mowed 40 acres.", "Partnered with St.."]) {
    const { kept, withheld } = withholdRecordLines(saved, false);
    assert.equal(kept, saved, saved);
    assert.equal(withheld.length, 0, saved);
  }
  const fresh = withholdRecordLines("Worked weekends.\nI was on parole.\nI was imprisoned.", false);
  assert.equal(fresh.kept, "Worked weekends.\nI was imprisoned.");
});

// ---- Independent review, round 1 (four findings) ----

test("review 1: a prefixed record word is still a record word, on every quiet path", () => {
  for (const s of ["I was reincarcerated in 2021.", "I was reconvicted in 2021.", "Re-incarcerated for 8 months.", "Rejailed over a missed fee.", "I completed a probationary term imposed by the court.", "GED earned while reincarcerated", "Welding while reincarcerated"]) {
    assert.equal(isRecordSensitive(s), true, s);
  }
  const bullet = "Returned to packing after I was reincarcerated.";
  const job = { title: "Warehouse Clerk", company: "Midstate Distribution", startDate: "2019", endDate: "2023", bullets: [bullet, "Packed 40 orders per shift."] };
  const p = toEmployerFacingProjection(doc([job], { education: [{ credential: "GED earned while reincarcerated", institution: "Adult Learning Center" }], skills: ["Welding while reincarcerated", "Forklift"] }));
  assert.deepEqual(p.experience[0].bullets, ["Packed 40 orders per shift."]);
  assert.equal(p.education.length, 0);
  assert.deepEqual(p.skills, ["Forklift"]);
  const r: any = profileToResume({ full_name: "Dana Example", work_history: [{ title: "Warehouse Clerk", company: "Midstate Distribution", start_date: "2019", end_date: "2023", bullets: [bullet, "Packed 40 orders per shift."] }] });
  assert.deepEqual(r.experience[0].bullets, ["Packed 40 orders per shift."]);
  assert.ok(!/reincarcerated/i.test(formatResumeDownload(doc([job]))));
});

test("review 1: a title that tells the person was held is never read as a profession", () => {
  for (const t of ["Kitchen Manager (while jailed)", "Peer Coordinator while serving my prison term", "Reentry Coordinator (estuve en prisi\u00f3n)", "Program Director during my incarceration", "Unit Manager, jailed 2015 - 2017", "Coordinator as an inmate", "Lead Specialist, convicted felon"]) {
    assert.equal(isJusticeProfessionTitle(t), false, t);
    assert.equal(isRecordSensitiveTitle(t), true, t);
  }
  for (const employer of ["Harbor Foods", "Stateville Correctional Center"]) {
    const p = toEmployerFacingProjection(doc([{ title: "Kitchen Manager (while jailed)", company: employer, startDate: "2015", endDate: "2017", bullets: ["Ran a crew of 9."] }]));
    assert.equal(p.experience[0].title, "", employer);
    const kept = toEmployerFacingProjection(doc([{ title: "Probation Officer", company: employer, startDate: "2015", endDate: "2017", bullets: ["Carried 60 cases."] }]));
    assert.equal(kept.experience[0].title, "Probation Officer", employer);
    assert.equal(kept.experience[0].company, employer === "Harbor Foods" ? employer : "");
  }
  assert.equal(isRecordSensitiveTitle("Reentry Case Manager"), false);
});

test("review 1: an abbreviation that ends a sentence still ends it", () => {
  const { kept } = withholdRecordLines("I worked at Acme Inc. I was in prison.", false);
  assert.equal(kept, "I worked at Acme Inc.");
  assert.equal(shieldDots("Acme Inc. I left."), "Acme Inc. I left.");
  assert.notEqual(shieldDots("Acme Inc. of Ohio"), "Acme Inc. of Ohio");
});

test("review 1: a cleaner never eats the line after a record line", async () => {
  const { parseTextToResume } = await import("../../components/resume/resumeParsers");
  const { buildForgeResumeContent } = await import("../forge-to-resume");
  const text = "WORK EXPERIENCE\nPacker | Midstate Distribution | 2019 - 2023\nOn probation\nPacked 40 orders per shift\nTrained 3 new hires";
  const a = JSON.stringify(parseTextToResume(text));
  assert.ok(a.includes("Packed 40 orders per shift"), a.slice(0, 600));
  assert.ok(!/probation/i.test(a), a.slice(0, 600));
  const b = JSON.stringify(buildForgeResumeContent({ forgeOutput: { resume: text } }));
  assert.ok(b.includes("Packed 40 orders per shift"), b.slice(0, 600));
  assert.ok(!/probation/i.test(b), b.slice(0, 600));
});

// ---- Independent review, round 2 ----

test("review 2: any inflection of an unambiguous record stem is caught, on intake, download and the visible filter", () => {
  for (const s of ["I was reparoled in 2021.", "I earned my GED between imprisonments.", "Unparoled until 2019.", "Two reimprisonments set me back.", "Ex-felon now mentoring others.", "Preconviction I drove trucks.", "Inmates' council secretary", "GED earned between imprisonments"]) {
    assert.equal(isRecordSensitive(s), true, s);
  }
  // The contract-law term and the other innocent controls still pass.
  for (const s of ["Applied the parol evidence rule in 30 contract disputes.", "Probate Paralegal", "Ran jailbreak detection tests on 14 apps.", "Organized the yearly remembrance for prisoners of war and the missing."]) {
    assert.equal(isRecordSensitive(s), false, s);
  }
  for (const bullet of ["I was reparoled in 2021.", "I earned my GED between imprisonments."]) {
    const job = { title: "Warehouse Clerk", company: "Midstate Distribution", startDate: "2019", endDate: "2023", bullets: [bullet, "Packed 40 orders per shift."] };
    const out = formatResumeDownload(doc([job], { education: [{ credential: "GED earned between imprisonments", institution: "Adult Learning Center" }] }));
    assert.ok(!/reparoled|imprisonments/i.test(out), out);
    assert.ok(out.includes("Packed 40 orders per shift."));
    const r: any = profileToResume({ full_name: "Dana Example", work_history: [{ title: "Warehouse Clerk", company: "Midstate Distribution", start_date: "2019", end_date: "2023", bullets: [bullet, "Packed 40 orders per shift."] }] });
    assert.deepEqual(r.experience[0].bullets, ["Packed 40 orders per shift."]);
  }
});

test("review 2: the profession reading needs the whole title to be an occupation", () => {
  for (const t of ["Peer Coordinator, prison work detail", "Kitchen Manager on parole", "Prison Yard Captain", "Laundry Coordinator, County Jail", "Shift Manager under probation", "Reentry Specialist (participant)", "Dorm Captain, Correctional Center"]) {
    assert.equal(isJusticeProfessionTitle(t), false, t);
    for (const employer of ["Harbor Foods", "Stateville Correctional Center"]) {
      const out = formatResumeDownload(doc([{ title: t, company: employer, startDate: "2015", endDate: "2017", bullets: ["Ran a crew of 9."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
      assert.ok(!out.includes(t), `${t} | ${employer}`);
      assert.ok(!/parole|prison|jail|probation|correctional/i.test(out), out);
    }
  }
  for (const t of ["Parole Agent", "Reentry Case Manager", "Probation Officer", "Senior Probation and Parole Officer", "Correctional Officer II", "Jail Chaplain", "Director of Reentry Services", "Justice-Involved Youth Program Coordinator", "Felony Paralegal", "Juvenile Detention Counselor", "Re-entry Employment Specialist"]) {
    assert.equal(isJusticeProfessionTitle(t), true, t);
    const out = formatResumeDownload(doc([{ title: t, company: "Northside Community Partners", startDate: "2015", endDate: "2017", bullets: ["Carried 40 cases."] }]));
    assert.ok(out.includes(t), t);
  }
});

// ---- Independent review, round 3 ----

test("review 3: letters that happen to spell a record word inside another word are not one", () => {
  for (const s of ["Implemented joinMaterials for the CAD exporter.", "Traduit les paroles de chansons pour les sous-titres.", "Applied the parol evidence rule in 30 contract disputes.", "Lifelong resident of the county.", "Wrote the terminMatesSync job in Go."]) {
    assert.equal(isRecordSensitive(s), false, s);
  }
  // Paired with real disclosures, which are still caught.
  for (const s of ["I was reparoled in 2021.", "Formerly-incarcerated mentor.", "Ex-inmate peer tutor.", "Supervised release ended; no longer a parolee.", "Co-convicted in 2012.", "Held in pre-trial detention.", "Fellow inmates elected me."]) {
    assert.equal(isRecordSensitive(s), true, s);
  }
  const out = formatResumeDownload(doc([{ title: "CAD Developer", company: "Tallgrass Software", startDate: "2019", endDate: "2023", bullets: ["Implemented joinMaterials for the CAD exporter.", "I was reparoled in 2021."] }]));
  assert.ok(out.includes("joinMaterials"));
  assert.ok(!out.includes("reparoled"));
});

test("review 3: a staff-sounding title in an entry that shows the person was held is blanked; the same title on a staff job stays", () => {
  const TITLE = "Jail Housing Unit Peer Liaison";
  assert.equal(isJusticeProfessionTitle(TITLE), true, "the title alone is ambiguous");
  const inside = { title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: ["Elected by fellow inmates to represent our housing unit.", "Ran a weekly meeting of 30 people."] };
  const staff = { title: TITLE, company: "Lake County Sheriff's Office", startDate: "2015", endDate: "2017", bullets: ["Hired to connect 4 housing units with reentry providers.", "Ran a weekly meeting of 30 people."] };
  assert.equal(hasInsideContext(inside.bullets), true);
  assert.equal(hasInsideContext(staff.bullets), false);
  const a = formatResumeDownload(doc([inside, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
  assert.ok(!a.includes(TITLE), a);
  assert.ok(!/jail|inmate/i.test(a), a);
  const b = formatResumeDownload(doc([staff]));
  assert.ok(b.includes(TITLE), b);
  // Intake reads the same way.
  const r: any = profileToResume({ full_name: "Dana Example", work_history: [
    { title: TITLE, company: inside.company, start_date: "2015", end_date: "2017", bullets: inside.bullets },
    { title: TITLE, company: staff.company, start_date: "2018", end_date: "2020", bullets: staff.bullets },
  ] });
  assert.equal(r.experience[0].title, "");
  assert.equal(r.experience[1].title, TITLE);
  for (const l of ["As an inmate I ran the law library desk.", "While incarcerated, led the unit's GED study group.", "Prison job: 40 hours a week in the laundry.", "Trained new workers during my sentence."]) assert.equal(isRecordSensitiveTitleIn("Reentry Peer Specialist", [l]), true, l);
  for (const l of ["Supervised 120 inmates per shift.", "Carried a caseload of 60 people on probation.", "Wrote release plans for 200 residents a year."]) assert.equal(isRecordSensitiveTitleIn("Correctional Officer", [l]), false, l);
});

// ---- Independent review, round 4 ----

test("review 4: a staff member's 'our unit' keeps the job; a direct 'I was an inmate there' takes the title", () => {
  const officer = { title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: ["Our unit handled 80 referrals a month.", "Met weekly with my case manager team on 60 open files."] };
  const out = formatResumeDownload(doc([officer]));
  assert.ok(out.includes("Probation Officer"), out);
  assert.ok(out.includes("Our unit handled 80 referrals a month."), out);
  const TITLE = "Jail Housing Unit Peer Liaison";
  for (const line of ["I was an inmate there when elected.", "I was incarcerated at the time.", "I was on work release for the last year.", "I had been jailed 3 months when I took this on."]) {
    const o = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!o.includes(TITLE), line);
    assert.ok(!/inmate|incarcerated|jail|work release/i.test(o), o);
  }
});

test("review 4: more prefixes and the English plural, next to the lyrics and CAD controls", () => {
  for (const s of ["I was overincarcerated by six months.", "Both of my paroles were revoked.", "My paroles ended in 2019.", "Two prior paroles.", "Wrongly-convicted and released in 2020.", "Misconvicted in 2011."]) assert.equal(isRecordSensitive(s), true, s);
  for (const s of ["Traduit les paroles de chansons pour les sous-titres.", "Implemented joinMaterials for the CAD exporter.", "\u00c9crit des paroles pour trois albums."]) assert.equal(isRecordSensitive(s), false, s);
  const out = formatResumeDownload(doc([{ title: "Subtitler", company: "Studio Nord", startDate: "2019", endDate: "2023", bullets: ["Traduit les paroles de chansons pour les sous-titres.", "Both of my paroles were revoked.", "I was overincarcerated by six months."] }]));
  assert.ok(out.includes("paroles de chansons"));
  assert.ok(!/revoked|overincarcerated/.test(out), out);
});

// ---- Independent review, round 5 ----

test("review 5: 'serving' and 'held' are work words on their own; with custody after them they take the title", () => {
  const staff = [
    "I was serving as shift supervisor for six officers.",
    "I was held accountable for reviewing each referral.",
    "Trained 12 new hires while serving as acting unit lead.",
    "I was serving 3 years as union steward.",
    "Carried a radio while inside the housing units.",
    "I have been serving the county for 9 years.",
  ];
  for (const line of staff) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Closed 40 files a quarter."] }]));
    assert.ok(out.includes("Probation Officer"), line);
    assert.ok(out.includes("Closed 40 files a quarter."), line);
  }
  const TITLE = "Jail Housing Unit Peer Liaison";
  const held = [
    "I was serving a four-year sentence when elected.",
    "I was serving time there.",
    "I was serving 18 months.",
    "Elected while serving my sentence.",
    "I was held in the county jail for two years.",
    "I was held at Lake County Detention Center.",
    "I was detained there in 2016.",
    "Earned a GED while inside.",
  ];
  for (const line of held) {
    assert.equal(hasInsideContext([line]), true, line);
    const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!out.includes(TITLE), line);
    assert.ok(out.includes("Cashier"), line);
  }
});

// ---- Independent review, round 6 ----

test("review 6: a length of service is a posting unless custody follows it", () => {
  const staff = [
    "I was serving 18 months with the county outreach team.",
    "I was serving 2 years at the county courthouse front desk.",
    "I was serving 18 months in the intake unit.",
    "I was serving 2 years in the jail's intake unit.",
    "Mentored interns while serving 2 years with the reentry team.",
    "I was serving time-sensitive warrants daily.",
    "I was serving a bid package to vendors each quarter.",
  ];
  for (const line of staff) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Closed 40 files a quarter."] }]));
    assert.ok(out.includes("Probation Officer"), line);
    assert.ok(out.includes("Closed 40 files a quarter."), line);
  }
  const TITLE = "Jail Housing Unit Peer Liaison";
  const held = [
    "I was serving 18 months.",
    "I was serving 18 months, and ran the unit meeting.",
    "I was serving 18 months in the county jail.",
    "I was serving 18 months at Lake County Detention Center.",
    "Elected while serving 5 years in state prison.",
    "I was serving 3 years for a drug charge.",
    "I was serving 2 years of a five-year sentence.",
    "I was serving 30 days in custody when elected.",
  ];
  for (const line of held) {
    assert.equal(hasInsideContext([line]), true, line);
    const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!out.includes(TITLE), line);
    assert.ok(out.includes("Cashier"), line);
  }
});

// ---- Independent review, round 7 ----

test("review 7: time served for a named offense is custody; 'inside' a workplace is a posting", () => {
  const staff = [
    "I was serving 18 months inside the courthouse as an interpreter.",
    "I was serving 2 years inside the intake unit.",
    "I was serving 3 years for the county.",
    "I was serving 3 years for Lake County Court Services.",
    "I was serving 3 years for county probation.",
    "Mentored interns while serving 2 years for youth on probation.",
    "I was serving 2 years at the county jail front desk.",
  ];
  for (const line of staff) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Closed 40 files a quarter."] }]));
    assert.ok(out.includes("Probation Officer"), line);
    assert.ok(out.includes("Closed 40 files a quarter."), line);
  }
  const TITLE = "Jail Housing Unit Peer Liaison";
  const held = [
    "I was serving 3 years for burglary.",
    "I was serving 3 years for armed robbery.",
    "Elected while serving 5 years for possession.",
    "I was serving 18 months inside.",
    "I was serving 18 months inside the county jail.",
    "I was serving 3 years for a probation violation.",
  ];
  for (const line of held) {
    assert.equal(hasInsideContext([line]), true, line);
    const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!out.includes(TITLE), line);
    assert.ok(out.includes("Cashier"), line);
    assert.ok(!out.includes(line), line);
  }
});

// ---- Independent review, round 8 ----

test("review 8: 'serving N years for X' has three answers: posting, offense, unknown", () => {
  const po = (line: string) => formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Ran weekly meetings.", "Closed 40 files a quarter."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
  // posting: the job and the line both stay
  for (const line of ["I was serving 3 years for drug court.", "I was serving 3 years for Hospice of Lake County.", "I was serving 2 years for the DUI task force."]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = po(line);
    assert.ok(out.includes("Probation Officer") && out.includes(line), line);
  }
  // unknown: never proof of custody. The job, its title and its other lines stay; the one line is held back.
  for (const line of ["I was serving 3 years for hospice.", "I was serving 3 years for XYZ.", "Trained staff while serving 2 years for dispatch."]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = po(line);
    assert.ok(out.includes("Probation Officer"), line);
    assert.ok(out.includes("Ran weekly meetings.") && out.includes("Closed 40 files a quarter.") && out.includes("Cashier"), line);
    assert.ok(!out.includes(line), line);
  }
  // offense: the person was held. Title and sentence both stay off the default download.
  const TITLE = "Jail Housing Unit Peer Liaison";
  for (const line of ["I was serving 18 months for DUI.", "I was serving 18 months for a DUI.", "I was serving 2 years for Burglary.", "I was serving 4 years for aggravated assault.", "Elected while serving 18 months for OWI."]) {
    assert.equal(hasInsideContext([line]), true, line);
    const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!out.includes(TITLE), line);
    assert.ok(!out.includes(line), line);
    assert.ok(out.includes("Cashier"), line);
  }
  // an offense this file has no word for: the sentence still never prints
  const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: ["I was serving 2 years for kiting.", "Ran a weekly meeting of 30 people."] }]));
  assert.ok(!out.includes("kiting"));
});

// ---- Independent review, round 9 ----

test("review 9: the last word of the phrase after 'for' decides, not a word nearby", () => {
  const po = (line: string) => formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Ran weekly meetings."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
  // postings: an offense word that only describes the work
  for (const line of [
    "I was serving 3 years for DUI prevention outreach.",
    "I served 3 years for theft prevention.",
    "I served 4 years for the Department of Human Services.",
    "Served two years for my country.",
    "I was serving 3 years for drug court.",
    "I was serving 2 years for a fraud prevention team.",
  ]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = po(line);
    assert.ok(out.includes("Probation Officer") && out.includes("Ran weekly meetings.") && out.includes("Cashier"), line);
    assert.ok(out.includes(line), line);
  }
  // offenses: a work word that only sits after the offense
  const TITLE = "Jail Housing Unit Peer Liaison";
  for (const line of [
    "I was serving 18 months for contempt of court.",
    "I was serving 18 months for DUI.",
    "I served 3 years for burglary.",
    "I was serving three years for burglary.",
    "Served 18 months for possession of a controlled substance.",
    "I was serving a year and a half for assault on an officer.",
    "I was serving 2 years for theft from the county.",
    "Served six weeks for a probation violation.",
  ]) {
    assert.equal(hasInsideContext([line]), true, line);
    const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!out.includes(TITLE), line);
    assert.ok(!out.includes(line), line);
    assert.ok(out.includes("Cashier"), line);
  }
  // spelled-out time is time: custody when the clause ends there, a posting with work after it
  assert.equal(hasInsideContext(["I was serving three years."]), true);
  assert.equal(hasInsideContext(["I was serving three years with the county outreach team."]), false);
});

// ---- Independent review, round 10 ----

test("review 10: an -ing word makes what follows the victim; one phrase has one last word; ambiguous crime words cost a line, never a job", () => {
  const TITLE = "Jail Housing Unit Peer Liaison";
  const liaison = (line: string) => formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
  const po = (line: string) => formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Ran weekly meetings."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
  // the sentence never prints by default
  for (const line of [
    "I served two years for defrauding the state.",
    "I was serving 3 years for robbing a church.",
    "Served 2 years for assaulting an officer.",
    "I was serving 18 months for writing bad checks.",
    "I served 2 years for drugs.",
  ]) {
    const out = liaison(line);
    assert.ok(!out.includes(line), line);
    assert.ok(out.includes("Cashier"), line);
  }
  // a coordinated offense is still an offense: title and sentence both go
  for (const line of ["I served 4 years for robbery and assault.", "I was serving 2 years for burglary and assault."]) {
    assert.equal(hasInsideContext([line]), true, line);
    const out = liaison(line);
    assert.ok(!out.includes(TITLE) && !out.includes(line) && out.includes("Cashier"), line);
  }
  // postings: the whole job stays, sentence included
  for (const line of [
    "I served two years for the state.",
    "I served three years for the fraud and abuse prevention team.",
    "I was serving 3 years for DUI prevention outreach.",
    "I served 2 years for the homicide unit.",
  ]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = po(line);
    assert.ok(out.includes("Probation Officer") && out.includes("Ran weekly meetings.") && out.includes("Cashier"), line);
    assert.ok(out.includes(line), line);
  }
  // work that ends on a word a crime also uses: the job always stays (the line may be held back)
  for (const line of [
    "I served 2 years for background checks.",
    "I served 4 years for food distribution.",
    "I served 3 years for narcotics.",
    "I served 3 years for substance abuse.",
    "I served 2 years for a staffing agency.",
  ]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = po(line);
    assert.ok(out.includes("Probation Officer") && out.includes("Ran weekly meetings.") && out.includes("Cashier"), line);
  }
});

// ---- Independent review, round 11 ----

test("review 11: a capitalized charge is not an employer; a team that investigates a crime is not an offense", () => {
  const TITLE = "Jail Housing Unit Peer Liaison";
  for (const line of [
    "I served two years for Grand Theft Auto.",
    "I served two years for grand theft auto.",
    "I served 3 years for Armed Robbery.",
    "I was serving 2 years for burglary and resisting arrest.",
    "I served 2 years for Felony Fraud Scheme.",
  ]) {
    const out = formatResumeDownload(doc([{ title: TITLE, company: "Lake County Jail", startDate: "2015", endDate: "2017", bullets: [line, "Ran a weekly meeting of 30 people."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(!out.includes(line), line);
    assert.ok(out.includes("Cashier"), line);
  }
  for (const line of [
    "I served three years for the team investigating fraud.",
    "I served 2 years for a unit prosecuting burglary.",
    "I served 4 years for the Lake County Fraud Unit.",
    "I served 2 years for Goodwill.",
  ]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = formatResumeDownload(doc([{ title: "Probation Officer", company: "Lake County Court Services", startDate: "2015", endDate: "2021", bullets: [line, "Ran weekly meetings."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
    assert.ok(out.includes("Probation Officer") && out.includes("Ran weekly meetings.") && out.includes("Cashier"), line);
  }
});

// ---- Independent review, X23 ----

test("review X23: a plural jailhouse is still a record word; a trustee of a fund is an office, a jail trustee is custody", () => {
  const one = (title: string, line: string) => formatResumeDownload(doc([{ title, company: "Corner Diner", startDate: "2015", endDate: "2017", bullets: [line, "Ran weekly meetings."] }, { title: "Cashier", company: "Corner Market", startDate: "2018", endDate: "2020", bullets: ["Ran a register."] }]));
  for (const line of ["I did time in two county jailhouses.", "I did time in a county jailhouse.", "I cooked in three jails."]) {
    const out = one("Kitchen Assistant", line);
    assert.ok(!out.includes(line), line);
    assert.ok(out.includes("Ran weekly meetings.") && out.includes("Cashier"), line);
  }
  for (const line of ["I served as a trustee for our employee pension fund.", "Served as trustee of the union health plan.", "I was a trustee on the library board."]) {
    assert.equal(hasInsideContext([line]), false, line);
    const out = one("Probation Officer", line);
    assert.ok(out.includes("Probation Officer") && out.includes("Ran weekly meetings.") && out.includes("Cashier"), line);
  }
  for (const line of ["I worked as a trustee in the kitchen.", "I served as a trusty on the grounds crew."]) {
    const out = one("Probation Officer", line);
    assert.ok(!out.includes("Probation Officer"), line);
    assert.ok(out.includes("Cashier"), line);
  }
});

