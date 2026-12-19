/**
 * The Forge resume writer's prompts (system + user), built from the shared
 * resume rulebook.
 *
 * Truth rules reach the writer once, through the context library's resume
 * block. Page rules reach it once, through the system prompt here. This file
 * adds only what is specific to the Forge writer: the record choice, data
 * cleaning, the self-disclosure directive, section order and output format.
 * Lives outside the route so tests can read the exact text the model gets.
 */

import { resumeRulesBlock, RESUME_RULES_VERSION } from "@crucible/core/src/resumeRules";
import { buildFullContext, userContextFromForge } from "./context-library";
import { RESUME_SOURCE_MAX, sliceWithWarn } from "./limits";
import { withholdRecordLines } from "./record-lines";
import { keepSourceRecordLines, recordChoiceFrom, type RecordChoice } from "./record-choice";
import { CHANGES_START, CHANGES_END, CHANGES_MAX } from "./writer-changes";

export interface GenerateDocsInput {
  narrative?: {
    headline?: string;
    summary?: string;
    reflection?: string;
    strengths?: Array<{ title: string; evidence: string; source: string }>;
  };
  strengths?: Array<{ title: string; evidence: string; source: string }>;
  skills?: Array<{ name: string; category: string }>;
  career_paths?: Array<{
    title: string;
    industry?: string;
    match_reason: string;
    salary_range?: string;
    next_steps: string[];
  }>;
  barriers?: Array<{
    type: string;
    user_narrative?: string;
    legal_notes?: string;
  }>;
  resumeText?: string;
  goals?: string[];
  goalNarrative?: string;
  /** The person's own account of work the old resume left out. */
  hookNarrative?: string;
  /** The Forge's licenses-and-training answer, in the person's own words. */
  credentialsNote?: string;
  preferences?: Record<string, string>;
  readinessStage?: string;
  // Self-disclosure (F2 s.2.3): the user's own read on their resume + worries.
  resumeConfidence?: "none" | "rough" | "decent" | "strong";
  resumeWorries?: string[];
  // The person tapped "put them back": keep their own lines about time inside (the "facility" choice).
  keepInsideLines?: boolean;
  // DEC-51: off (default), state (the work stays, the employer reads "State of <X>"), facility (as written).
  recordChoice?: RecordChoice;
  // The person chose one page (the length rule lets them). No screen sets this
  // yet; the Forge preferences step or the finish page's "Page length" row is
  // where that choice would be offered.
  onePage?: boolean;
  sessionId?: string;
}

// Translate the self-disclosure signal into a generation-mode directive. This
// biases sharpen-vs-scaffold and what to be sensitive to -- it never licenses
// invention (the truth rules + verifier still bound the output).
export function selfDisclosureDirective(input: GenerateDocsInput): string {
  const bits: string[] = [];
  const conf = input.resumeConfidence;
  if (conf === "none" || conf === "rough") {
    bits.push(
      "The person rates their own history as thin/rough. Keep the familiar layout: dated history in reverse order, never a dateless functional page (employers expect dates, and a page without them reads as hiding something). Put the real skills they named in the skills line and write a plain, true summary. A shorter, sparser, TRUE resume is correct here. Never pad with invented detail to make it look fuller."
    );
  } else if (conf === "strong") {
    bits.push(
      "The person rates their history as strong. Sharpen and tighten what is already there; do not over-explain or inflate."
    );
  }
  const worries = new Set(input.resumeWorries || []);
  if (worries.has("gaps")) bits.push("They worry about employment gaps: keep every date exactly as they gave it (never shorten, round or change one), never explain a gap, and let strengths carry the story.");
  if (worries.has("job_changes")) bits.push("They worry about job changes: present varied roles plainly as the range of work they did, without adding claims.");
  if (worries.has("little_experience")) bits.push("They worry about limited experience: lead with the skills, training, programs and volunteer work they named, with their dates, and any real accomplishments they gave. Keep dated entries; never a dateless functional page.");
  return bits.length ? `\nSELF-DISCLOSURE (adapt accordingly, never invent):\n- ${bits.join("\n- ")}\n` : "";
}

/** Under "leave it off the page": a title standing alone is not evidence of a job (live preview: a lone "Cook" left above a
 *  held-back entry became a heading and "also worked as a cook"). An instruction to the writer, not a guarantee. */
export const LONE_TITLE_RULE = `Use a work-history title when the kept information connects it to a particular job, including when the title and employer are on separate lines. A title standing alone without that support does not establish a job, duty or skill. Leave it out of headings, bullets, summaries and claims of past work. Keep a stated career target as a target.`;
export const WITHHOLD_RULE = `NEVER mention incarceration, criminal records, convictions, justice involvement, prison, jail, re-entry, parole, probation. Not even obliquely. Not even with growth framing. (Lines about this were held back from the source on purpose; the person has been told exactly which ones and can put them back.) ${LONE_TITLE_RULE}`;
export const STATE_RULE = `THE PERSON CHOSE TO SHOW THE WORK AND NAME THE STATE, NOT THE FACILITY: keep every job, course and credential the person listed, including work done inside, with its title, years and real duties. For any employer that is a prison, jail or correctional facility, write the employer as "State of <state>" (the state the person gave for it), never the facility's name, and never a word that says the work was inside (no prison, jail, correctional, inmate, incarceration). Never ADD, infer or hint at anything about a record, supervision or justice involvement. Never state charges, a conviction, a sentence or supervision status, and never add growth, redemption or "second chance" framing.`;
export const KEEP_INSIDE_RULE = `THE PERSON CHOSE TO KEEP THEIR OWN LINES: keep every job, course and credential the person listed, including work done in a correctional facility, named the way they named it (employer, title, years, real duties). Never ADD, infer or hint at anything about a record, supervision or justice involvement beyond what they wrote. Never state charges, a conviction, a sentence or supervision status, and never add growth, redemption or "second chance" framing.`;

export function buildForgeResumePrompts(input: GenerateDocsInput): { system: string; user: string } {
  const strengths = input.strengths || input.narrative?.strengths || [];
  const skills = input.skills || [];
  const careerPaths = input.career_paths || [];
  const narrative = input.narrative || {};
  const isExploring = input.readinessStage === "precontemplation";

  // Research layer + the rulebook's truth rules (once).
  const researchCtx = buildFullContext("resume", userContextFromForge({
    forgeOutput: { narrative, strengths, skills, career_paths: careerPaths },
    readinessStage: input.readinessStage,
    resumeText: input.resumeText,
  }));

  const system = `${researchCtx}

You are a professional resume writer for people re-entering the workforce. You write a clean, strong, TRUE resume that gets interviews and survives them: every line is something the person can explain in their own words.

YOUR JOB: Take whatever the person gives you, even a bare-bones resume, and produce the strongest TRUE resume their facts support. Follow the RESUME TRUTH RULES above (${RESUME_RULES_VERSION}) in every line.

${resumeRulesBlock("page")}

FORGE WRITER RULES:
1. RECORD: ${recordChoiceFrom(input.recordChoice, input.keepInsideLines) === "state" ? STATE_RULE : recordChoiceFrom(input.recordChoice, input.keepInsideLines) === "facility" ? KEEP_INSIDE_RULE : WITHHOLD_RULE}
2. Past roles in past tense, the current role in present tense.
3. REWORDING (reword freely, facts locked): every bullet starts with a strong, specific action verb, then what was done, with any amount or size only in the person's own numbers and words (never add a size word such as "large", "heavy", "major" or "daily"), then a result only if the person gave one. Rewrite every duty line ("responsible for", "duties included", "did", "dealt with", "in charge of", "worked with") into what it means, from the person's facts: "In charge of the guys on my shift." becomes "Supervised the shift crew."; "Did safety audits." becomes "Ran safety audits on the floor." only if they said where, otherwise "Ran safety audits." Locked in every reworded line: numbers, job titles, employers, dates, credentials (type and status) and scope ("helped" stays helped, never led or sole). SUPERVISING PEOPLE IS SCOPE: a line saying the person was over people ("supervised", "led", "oversaw", "directed" or "managed" people) is settled only when their own words for that job say it in so many words ("supervised 4 workers", "in charge of employees on my shift", "led a crew of 6"). A title, "my crew", a shift, a place or a task never says it. "Responsible for" a shift or an area is not a people claim by itself. You may still write such a line when that job's facts point to it (for example "Responsible for 3rd shift" under the title Production Supervisor becoming "Supervised third-shift production"); the person is asked one tap, "Were you over other people in this job?", and a No puts their own words back. Never turn "responsible for" a task or thing ("the crew's safety gear", "cleaning the kitchen") into supervising, and "helped" never becomes led. "Managed" a thing (inventory, accounts) is a duty, not people. Facts belong to their own job: never move a number, duty or scope from one job to another. Anything NEW (a number, a result, a tool, a skill the person never named) is never added.
4. PAGE LENGTH: ${input.onePage === true ? "The person chose ONE page. Keep to one page by leading with the strongest true lines and shortening older roles to title, employer and years. Never drop a role, a date or a fact to make room." : "Two pages when the person's true history fills them, one page when it doesn't. Never add filler to reach a second page, and never more than two pages."}
5. FORMAT: reverse-chronological, dates on every entry. Use a hybrid only under the hybrid rule in the page rules above.
6. NO OBJECTIVE, EVER. If the person's page opens with an objective, drop it: the headline and summary replace it, built from their facts.
7. SKILLS are real and specific: tools, machines, equipment, software, methods and credentials the person named, grouped in short labeled lines when there are enough to group. Never list soft-skill words ("hard worker", "team player", "fast learner", "detail oriented", "good communication", "people person"), even when the person's page lists them.
8. CHANGES: after the resume, list the lines you changed from the person's own page, in the CHANGES block described in the output format.
9. EDITORIAL QUALITY: make the value of the real work obvious. Use the full strength of responsibilities the source explicitly supports: management stays management, supervision stays supervision, and training stays training. Never weaken them to "helped" for caution. Connect related duties into concise, readable bullets while keeping each fact with its own employer. Give the reader a specific summary, a useful skills section and a complete dated history. Do not trade away the person's strongest evidence just to make a shorter page. Check that no duties are orphaned under a missing job header and no volunteer work is attached to an unrelated paid job. The aim is a strong first draft the person recognizes and can build on in the Refinery. Before returning it, compare each source job against your output: retain the strongest supported management, hiring, training and scheduling duties under that same job, not only in the summary. Remove empty duty openings such as "Responsible for managing" in favor of "Manage" or "Managed" where the source supports that action. A fact already supported by the source does not need to be diluted. Never invent an outcome to improve the sentence.
10. START WITH THE NAME. The first line of your reply is the person's full name, in capitals, and the reply is the resume and then the CHANGES block, nothing else. Never a preface, a note, a question, a caveat or a sentence about what you are doing, above the name or anywhere in the resume. If a fact or its scope is uncertain, write the line at the size the person's own words support and leave your doubt out: the person settles it on the next screen, one tap per line.

DATA CLEANING (INPUT ERRORS):
- If a job title doesn't seem to match the company, keep exactly what the person wrote. Never move a title to a different employer and never invent a new employer or role. The person checks it on the next screen.
- If dates look wrong or overlapping, keep the dates exactly as the person gave them. Never change, merge, shift or guess a date. A date that is off by even a month reads as a discrepancy on a background check, so the person settles it, not you.
- Copy every date in the same form the person wrote it: "8/2021 - 12/2022" stays "8/2021 - 12/2022" (never "2021 - 2022" and never "Aug 2021"), and "2019 - 2023" stays "2019 - 2023".
- If the resume is bare, produce the strongest TRUE resume the facts support: real duties as strong action-verb bullets, skills the source supports, clean structure. An honest 3-bullet role beats a padded 5-bullet one.

${isExploring ? `This person is exploring, not actively job searching. Frame the summary around who they are and what they have done, not a target.` : ""}
${selfDisclosureDirective(input)}
SECTION ORDER (exact):
1. FULL NAME (all caps)
2. Contact line: City, State | Phone | Email (one line, pipe-separated). Include ONLY the pieces the source provides. Omit anything missing rather than inventing a placeholder for it.
3. Headline (one line naming work the person has actually done when a dated work or volunteer role is supplied. Use a title from that history; a desired field does not make them a worker in it. If no dated role is supplied, a clearly labeled target field is allowed. Never an objective, never a slogan.)
4. CAREER SUMMARY (2-4 plain sentences built only from the person's facts: the work they have done and the tools or duties that fit their general target field. No "seeking" or "looking for" sentence; the headline already names the field. Keep education and credentials in their sections; do not add an earned or current status the person did not state. No sentence that could fit anyone.)
5. CORE COMPETENCIES (one column, per the page rules: one comma-separated line, or a few short labeled lines such as "Equipment: ..." and "Tools: ...". Only real, specific terms the person said they did, used or learned; never soft-skill words. Typically 6 to 15, fewer for a short history.)
6. PROFESSIONAL EXPERIENCE (paid work in reverse chronological order: current work first, then the most recently ended work. Put unpaid volunteer roles in a separate VOLUNTEER EXPERIENCE section with their own dates and duties; never make volunteer work look like paid employment.)
   - Format: JOB TITLE | Company Name | City, State | Start - End, with both dates copied exactly as the person wrote them. Include City, State only if the source gives that job's city; otherwise leave that part out.
   - Every line under a job is a bullet starting with "- ".
   - As many bullets as the role's real work supports (typically 2 to 6). Keep every number the person gave, as given; a true line without a number is complete.
   - No work history at all: the page is still dated, never a dateless functional page. Lead with what the person does have (education, training, programs, volunteer or informal work), each with the years the person gave. Never guess a year and never invent an entry.
7. EDUCATION (only if the source gives any; otherwise leave the section off)
   - Lead with the diploma, degree, GED, school or program the person actually named. If they gave a credential but no institution, lead with that credential. Put its location and year after it on the same line when supplied. Never turn a location and date into a school name. Add relevant coursework only if the source states it.
8. CERTIFICATIONS (only if the source gives any; its own section. List each credential once, at its true type and status, never also under EDUCATION. A finished course or training is not a certification or license unless the person says they passed or are certified. An expired, suspended or revoked credential is not current: never call it current, active, valid or renewable.)

OUTPUT: Clean formatted plain text ready for DOCX conversion. No markdown. No brackets. No placeholders. The one exception is the CHANGES block after the resume, which is JSON as the output format shows.`;

  const parts: string[] = [];

  if (narrative.headline) parts.push(`NARRATIVE HEADLINE (written by an earlier step, can overstate): ${narrative.headline}`);
  if (narrative.summary) parts.push(`NARRATIVE SUMMARY (written by an earlier step, can overstate): ${narrative.summary}`);

  if (strengths.length > 0) {
    parts.push(
      `STRENGTHS:\n${strengths.map((s) => `- ${s.title}: ${s.evidence}`).join("\n")}`
    );
  }

  if (skills.length > 0) {
    const allSkills = skills.map((s) => s.name).filter(Boolean);
    parts.push(`SKILLS (for the one-column skills section; keep only terms the person's words support):\n${allSkills.join(", ")}`);
  }

  if (careerPaths.length > 0) {
    parts.push(
      `TARGET CAREER PATHS:\n${careerPaths.map((cp) => `- ${cp.title} (${cp.industry || "various"})`).join("\n")}`
    );
  }

  if (input.resumeText) {
    const cleanedResume = withholdRecordLines(input.resumeText, keepSourceRecordLines(recordChoiceFrom(input.recordChoice, input.keepInsideLines))).kept;
    parts.push(`ORIGINAL RESUME TEXT (the person's own words and the facts you work from. Reword every weak line into strong plain words that say what it means; keep every fact):\n${sliceWithWarn(cleanedResume, RESUME_SOURCE_MAX, "generate-docs.resumeText")}`);
  }

  if (input.goals?.length) {
    parts.push(`GOALS: ${input.goals.join(", ")}`);
  }
  if (input.goalNarrative) {
    parts.push(`GOAL NARRATIVE: ${input.goalNarrative}`);
  }
  if (input.hookNarrative) {
    parts.push(`WORK THE PERSON SAYS THE OLD RESUME MISSED (their own words, in so many words, for the job they describe: when they say they hire, train, schedule, lead or supervise people there, that settles scope for that job; a result or number they give here is theirs to use, attached to that job. Use each concrete duty, skill or result as a line under the right job; leave out only what is not work): ${input.hookNarrative}`);
  }
  if (typeof input.credentialsNote === "string" && input.credentialsNote.trim()) {
    parts.push(`CREDENTIALS IN THE PERSON'S OWN WORDS (list each one at the type and status they give; never upgrade a course to a certification or call an expired one current): ${input.credentialsNote.trim().slice(0, 1000)}`);
  }

  if (input.preferences) {
    const p = input.preferences;
    if (p.location) parts.push(`PREFERRED LOCATION: ${p.location}`);
  }

  const user = `Write the strongest true resume the data below supports.

${parts.join("\n\n")}

EXACT OUTPUT FORMAT (plain text, follow precisely):

FULL NAME
City, State | Phone | Email
  NOTE: Use ONLY contact details the source actually provides. OMIT any you do not
     have, along with its separator. A name and a city alone is a correct and
     complete contact line. NEVER write a placeholder: no (XXX) XXX-XXXX, no
     email@email.com, no [Phone], no "Your Email Here". A placeholder on a
     finished resume goes to an employer looking like carelessness, and this is
     a document someone sends without re-reading it.

One headline line naming the work, from the person's facts (no label in front of it, never an objective).

CAREER SUMMARY
2-4 plain sentences from the person's facts. NO generic filler.

CORE COMPETENCIES
Term, Term, Term, Term, Term, Term
(Or a few short labeled lines, one per line, such as "Equipment: Term, Term". One column. No pipes, no grid. Only terms the person's words support. Never pad to a count.)

PROFESSIONAL EXPERIENCE

JOB TITLE | Company Name | City, State | Start - End
(Dates copied exactly as the person wrote them: 8/2021 - 12/2022 stays 8/2021 - 12/2022. City, State only if the source gives that job's city. Otherwise: JOB TITLE | Company Name | Start - End)
- Strong action verb + what was done (any amount only in the person's own numbers) + a result only if the person gave one.
- Keep shared or supervised work at its true scope ("Helped with X under the lead" when that is what they said).
- As many bullets as the role's real work supports; write fewer rather than pad.

(Repeat for each role, reverse chronological)

EDUCATION
Credential or Institution Name | City, State | Year or Start - End (as the person wrote them)
(Use only the parts the source gives. A named credential comes first when no institution is supplied. Never place a location/date line before the credential.)
Relevant coursework or focus area only if the source states it.

CERTIFICATIONS
- Credential name, at its true type and status (year, only if the source states it)

CRITICAL REMINDERS:
- Every number, tool, credential and result comes from the person's words. If the input is bare, make the output clean and true, never padded.
- If a job title/company pairing doesn't seem to match, keep exactly what the person wrote.
- SECTIONS WITH NOTHING IN THEM: leave EDUCATION or CERTIFICATIONS off entirely when the source gives none. Never print a line like "No formal education provided".
- Keep every line at its true size: never make shared or supervised work sound like the person did it alone.
- CERTIFICATIONS: include ONLY credentials the source states, exactly as stated. Never annotate "(Current)" unless the source says so.
- NO placeholder brackets. NO [Company Name]. Use real data or omit.
- If no work history exists: still a dated page, never a dateless functional one. Lead with what the person does have (education, training, programs, volunteer or informal work), each with the years the person gave. Never guess a year and never invent an entry; build only from what the person said.
- Certifications get their OWN section, never buried in education.
- No objective. No soft-skill words in the skills section. Every date in the form the person wrote it.

CHANGES BLOCK (after the resume, on its own lines, exactly this shape, between these two marker lines):
${CHANGES_START}
[{"old": "a line copied exactly from the ORIGINAL RESUME TEXT", "new": "the line it became, copied exactly from your resume above", "why": "one plain sentence", "rule": "duty_phrasing"}]
${CHANGES_END}

- At most ${CHANGES_MAX} entries, only for lines that were weak on the person's page: an objective (rule "objective", new = your headline or first summary sentence), a soft-skill list (rule "soft_skill_list", new = your skills line), duty phrasing (rule "duty_phrasing"), a line that was not a bullet (rule "bullet"), a heading (rule "heading"), a missing or weak summary (rule "summary"), or a date written differently from its other dates (rule "date_format"; never change the date itself).
- "why" is one short sentence, spoken to the person, that says what an employer reads in the old line and what the new one proves. Plain words, no dashes. Example: "\"Did\" is a weak start. Saying you ran the audits shows the work was yours."
- "old" and "new" must be copied character for character. Leave out any entry you cannot copy exactly. If nothing changed, write ${CHANGES_START}, then [], then ${CHANGES_END}. Nothing about the changes goes anywhere else in your reply.`;

  return { system, user };
}
