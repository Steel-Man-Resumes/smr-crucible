type Note = readonly [RegExp, string];

// Only the server's staff context can enable these. A message cannot select a role.
const staffNotes: Note[] = [
  [/\b(?:pre-test|post-test|measure learning)\b/i, "Use a fictional case before and after. Count answers that identify the limit and next action. Keep only anonymous totals. This cannot establish hiring impact."],
  [/\bDOC [Tt]ablets?\b|\b[Ff]acility (?:deployment|walkthrough|tour|tablets?)\b/, "For a facility, start with a paper lesson and the record choice in the walkthrough. Confirm local device and content rules. A demonstration establishes no deployment."],
  [/\b(?:funder report|placement report|program report|SMR report)\b/i, "Verify the dates and population covered. A sample placement is fictional. Report totals alone cannot show the program caused a hire."],
  [/\b(?:staff (?:tour|walkthrough)|(?:tour|walkthrough)(?: should (?:I|we) (?:use|show))? for (?:our )?staff)\b/i, "Use https://forge.steelmanresumes.com/walkthrough. For the entrance tour use Help and tour. Use the Settings tour for sharing controls and the staff tour for Today. Show Forge for a first draft, Programs for staff follow-up or report scope, and employer evidence for hiring questions."],
];

const publicNotes: Note[] = [
  [/\b(?:work on paper|paper exercise|paper lesson|paper workbook|the workbook|workbook offline)\b/i, "Use the fictional paper case. Underline one fact and one assumption. Keep personal history out of class. The workbook needs no account."],
  [/\b(?:hiring game|SMR (?:book|course series|ebook)|book in the Forge)\b/i, "The Hiring Game is a draft book with seven courses and a paper workbook. It teaches how to check a claim and choose the next action. Forge and Refinery help you do the work. For a fictional exercise, open https://www.steelmanresumes.com/guides#hiring-game. Use it on paper or with a class."],
  [/\b(?:Forge walkthrough|Refinery walkthrough|entrance tour|settings tour|(?:tour|walkthrough) (?:covers|shows|for|about) employer evidence|employer evidence tour|SMR tour)\b/i, "Use https://forge.steelmanresumes.com/walkthrough. For the entrance tour use Help and tour. Use the Settings tour for sharing controls and employer evidence for hiring questions."],
  [/\b(?:program sharing|sharing and privacy|stop access|stop sharing|see (?:my|their) (?:interview answers|practice answers|record plan|disclosure plan|resumes?|applications?|vault files|progress)|what can (?:my )?(?:case manager|staff) see)\b/i, "Check required program items separately from optional sharing. If you share progress, staff can see practice counts and whether you made a record plan. Program sharing excludes interview answers, disclosure text and Vault files. Staff can read details you copy into a shared item. Stopping access blocks future viewing through that permission. Programs can see if you stop a required item. Existing copies can remain."],
  [/\b(?:the vault|vault files|vault (?:the )?resume tool|where is vault|my resumes|private documents)\b/i, "My resumes is under Tailor and package at /dashboard/vault. Vault is under Plan what to say at /dashboard/documents."],
  [/\b(?:employer mark|employer badge|badge mean(?:s)? (?:they|I|the employer)|hiring badge|hires people with records)\b/i, "Check the employer source, date and expiry. A mark cannot promise an opening or a hire."],
  [/\b(?:local help|confirm a ride|verify a listing)\b/i, "Open What comes next, then Local help. Call the provider to verify eligibility and capacity today."],
  [/\b(?:resume check|document generation|free learner account|refinery account|sign in to (?:the )?(?:Forge|Refinery))\b/i, "The resume check is public. Expect a free learner account for document generation. Complete the profile and resume steps when prompted."],
  [/\b(?:at Finish|Finish check|unresolved questions)\b/i, "At Finish check the draft against the source and resolve open questions before downloading."],
  [/\b(?:practice (?:an|my) interview|practice by voice|voice practice|interview practice|panel interview|mock interview)\b/i, "Practice by text or voice where available. If voice is locked, use a program code or ask Steel Man Resumes for access. If Panel interview appears, one simulation plays a manager, supervisor and coworker. If you see Use camera during voice practice, it is optional and only helps with framing. Keep the answer in your own words."],
  [/\b(?:apply and track|saved application|application submitted|mark (?:it|my application) submitted)\b/i, "Use Apply and track. Verify submission at the source. A saved file is not a receipt."],
];

export function learningNote(question: string, staff = false) {
  const text = question.slice(0, 4000).normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");
  const notes = staff === true ? [...staffNotes, ...publicNotes] : publicNotes;
  const facts = notes.filter(([pattern]) => pattern.test(text)).slice(0, 3).map(([, answer]) => answer);
  if (!facts.length) return "";
  const next = staff === true ? "Give a facilitator one concrete exercise. " : "Offer one next action. ";
  return "\nSMR reference, only if relevant. " + next + facts.join(" ") + "\n";
}
