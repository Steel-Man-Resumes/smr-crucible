// Public teaching facts only. No transcript, account data or external lookup.
const lessons: [RegExp,string][] = [
 [/staff edition|own curriculum|existing class|already teach/i,"Keep your assignment. The draft staff edition maps each lesson to a tool, a paper case and a check for understanding. Try T3 in a resume lab."],
 [/paper|offline|no internet|workbook/i,"Use the fictional paper case. Underline one fact and one assumption. Keep personal history out of class. The workbook needs no account."],
 [/pre.?test|post.?test|measure learning/i,"Use a fictional case before and after. Count answers that identify the limit and next action. Keep only anonymous totals. This cannot establish hiring impact."],
 [/co.?brand|our logo/i,"A private sample can use a program name and colors. Confirm permission before using a logo. Ask Troy about availability."],
 [/hiring game|ebook|the book|course|workbook/i,"The Hiring Game is a draft book with seven courses and a paper workbook. It teaches how to check a claim and choose the next action. Forge and Refinery help you do the work. For a fictional exercise, open https://www.steelmanresumes.com/guides#hiring-game. Use it on paper or with a class."],
 [/facility|prison|tablet|\bDOC\b/i,"For a facility, start with a paper lesson and the record choice in the walkthrough. Confirm local device and content rules. A demonstration establishes no deployment."],
 [/tour|walkthrough|after a call/i,"Use https://forge.steelmanresumes.com/walkthrough. For the entrance tour use Help and tour. Use the Settings tour for sharing controls and the staff tour for Today. Show Forge for a first draft, Programs for staff follow-up or report scope, and employer evidence for hiring questions. For a follow-up, ask Troy if an audience PDF is approved. Do not claim it was sent."],
 [/sharing|see my|see their|see the|stop access|staff see/i,"Check required program items separately from optional sharing. Activity may be visible. Program sharing excludes interview answers, disclosure text and Vault files. Staff can read details you copy into a shared item. Stopping access blocks future viewing through that permission. Programs can see if you stop a required item. Existing copies can remain."],
 [/vault|my resumes|private documents/i,"My resumes is under Tailor and package at /dashboard/vault. Vault is under Plan what to say at /dashboard/documents."],
 [/\bmark\b|badge|hire me|guarantee/i,"Check the employer source, date and expiry. A mark cannot promise an opening or a hire."],
 [/local help|\bride\b|listing/i,"Open What comes next, then Local help. Call the provider to verify eligibility and capacity today."],
 [/sign.?in|login|account|resume check/i,"The resume check is public. Expect a free learner account for document generation. Complete the profile and resume steps when prompted."],
 [/finish|unresolved/i,"At Finish check the draft against the source and resolve open questions before downloading."],
 [/placement|report|funder/i,"Verify the dates and population covered. A sample placement is fictional. Report totals alone cannot show the program caused a hire."],
 [/practice|interview/i,"Practice by text or voice where available. If Panel interview appears, one simulation plays a manager, supervisor and coworker. If you see Use camera during voice practice, it is optional and only helps with framing. Keep the answer in your own words."],
 [/application|submitted/i,"Use Apply and track. Verify submission at the source. A saved file is not a receipt."],
];
export function learningNote(question:string,staff=false){
 const facts=lessons.filter(([pattern])=>pattern.test(question.slice(0,4000))).slice(0,3).map(([,answer])=>answer);
 if(!facts.length)return "";
 return "\nSMR reference, only if relevant. "+(staff?"Give a facilitator one concrete exercise. ":"Offer one next action. ")+facts.join(" ")+"\n";
}
