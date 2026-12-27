## 2026-12-27: Dated local help listings (local, unreleased)

- An otherwise eligible service with a lapsed check stays in band C after 90 days. The original check date remains visible. This does not renew any checks or change withdrawals, closed services, employers or the checked list.

## 2026-12-08: A job moved straight to an interview gets an applied date (local, unreleased)

- A saved job moved straight to a later stage ("I got an interview", heard back, or an offer) now gets the day it was moved as its applied date, unless it already has one. Before, it never got a date, so it was left off the printed job search record and the tracker had no way to add one. Moving a job to a later stage never moves a date it already has.
- Saved, declined and removed jobs are unchanged. Removing a saved job still leaves it with no date.
- Rows moved before this change keep no date, and moving them on between later stages does not date them (that day could be weeks after the real application). Nothing already stored was changed. The record still names those on screen so the person can write them in.
- The record's date line says the date can be the day a job was moved to a later stage.

## 2026-12-08: Print my job search (local, unreleased)

- The application tracker has a new action, "Print my job search". A person picks the dates (last 7 days, last 30 days, this month, last month, everything, or their own dates) and prints a plain record of the jobs they marked as applied: the date they marked it, employer, job title, location when the tracker has one, and the current stage with the day it last changed. Oldest first.
- The record is the person's own list and says so in one sentence. It does not say anyone checked it. Notes are never printed, and jobs with no date applied are left out, with the count and the reason shown on screen.
- The date on the record is the day the person marked the job as applied in the tracker, which can be later than the day they applied. The printed sheet says so under the table, and the column reads "Date marked applied". A job moved to a later stage (heard back, interview, offer) without being marked as applied has no date; the screen names each of those so the person can write it in. Saved jobs and removed ones with no date are only counted.
- Days are counted in the person's own time zone, both end days included. Printing uses the browser: black on white, US Letter, the table header on every page. English and Spanish.
- No new data is stored and no route changed: the record is drawn from the tracker rows the page already loads. The action is hidden while an administrator is viewing an account as someone else.

## 2026-12-02: Record-word filters match whole words (local, unreleased)

- The quiet record filters (resume intake, the download and print projection, the legacy text import and the tailored-resume gate) each carried their own copy of a substring list. A substring matches the ordinary words built on it, so "probate", "probationary period", "corrections to the ledger", a school detention and any line naming one Wisconsin town were removed as if they were a record, with no notice. All four now share one whole-word test in `apps/consumer/lib/record-words.ts`.
- A job title that names a justice-field profession (probation officer, reentry case manager, correctional officer, jail chaplain) stays on the page, so the job is no longer dropped from the download for having no title. The employer and every line under it are still tested.
- The default is unchanged: a record stays off the page unless the person chooses otherwise. Facility names in the employer slot still come off. "Inmate" and "justice-impacted" are now on the list, and the visible Forge filter now holds back a "penitentiary" entry.
- The "delete to the end of the sentence" cleaners no longer cross a line break or stop at a decimal point or "St.", which used to leave a fragment or fuse two jobs.
- After independent review: a prefixed record word ("reincarcerated", "reconvicted") and a court-ordered "probationary term" are caught; a title that says the person was held ("Kitchen Manager (while jailed)") is never read as a profession; an abbreviation that ends a sentence still ends it; a cleaner never removes the line after a record line.
- After a second review round: any word built on an unambiguous record stem counts ("reparoled", "imprisonments"), and a title keeps the profession reading only when every word in it is a role word, a justice-field word or a rank word ("Peer Coordinator, prison work detail" and "Kitchen Manager on parole" are blanked).
- After a third review round: a record word is matched whole, with a short list of real prefixes in front ("re", "ex-", "formerly-"), never as letters inside another word ("joinMaterials", French "paroles"). A staff-sounding title is blanked when the employer line or the lines under it show the person was the one held ("fellow inmates", "as an inmate", "our housing unit", "during my sentence").
- After a fourth review round: "our unit" and "my case manager" no longer count as signs the person was held (a probation officer's unit handles referrals too); a direct "I was an inmate there" does. More prefixes ("overincarcerated") and the English plural "paroles" are caught.
- After a fifth review round: "serving" and "held" count as signs the person was held only with custody after them ("serving a sentence", "held in the county jail"). A staff line such as "I was serving as shift supervisor" or "I was held accountable for each referral" no longer takes the job off the download.
- After a sixth review round: a length of time after "serving" counts only when the clause ends there or a place of custody, a sentence or a charge follows ("serving 18 months in the county jail"). "Serving 18 months with the county outreach team" is a posting and the job stays.
- After a seventh review round: time served "for" something counts as custody unless what follows opens like an employer or the people served ("for the county", "for Lake County Court Services"), so a named offense is caught without a list of offenses. "Inside" after a length of time counts only when it ends the clause or a place of custody follows; "inside the courthouse as an interpreter" is a posting.
- After an eighth review round: "serving N years for X" has three answers. A named offense, capitalized or an acronym ("for DUI"), means the person was held. An employer or the people served ("for drug court", "for the county") is a posting. Anything else is not proof of custody: the job, its title and its other lines stay, and only that one line is held back.
- After a ninth review round: the phrase after "for" is read to its first preposition and its last word decides. "Contempt of court" is contempt (an offense); "DUI prevention outreach" is outreach (a posting). A word that only sits nearby decides nothing. "Served" counts like "serving", and spelled-out lengths of time ("three years", "a year and a half") count like digits.
- After a tenth review round: an -ing word makes what follows the victim, not an employer ("defrauding the state" is never read as a posting). A phrase joined by "and" has one last word ("the fraud and abuse prevention team" is a team). Only singular words that name a crime and nothing else mean the person was held; a phrase that ends on a word ordinary work also uses ("background checks", "code violations") costs that one line, never the job.
- After an eleventh review round: a capitalized charge ("Grand Theft Auto") is not read as an employer name, and an -ing word before the last word blocks both readings ("the team investigating fraud" keeps the job).
- After release review (X23): "jailhouses" is caught again. A trustee line reads as custody on every input, as it did before this work (an exception for fund and board trustees let an inside job print and was taken back out, review X24). The visible Forge filter goes back to the word list every saved receipt was issued under, so the signed-in recheck reads saved pages exactly as before; "penitentiary" and the prefixed forms return to that filter with a recheck that knows a receipt's age.
- Not in this change: telling the person what the quiet filters held back and letting their record choice turn them off. Lines that use a record word in a justice-field job ("supervised 120 inmates") are still removed quietly.

## 2026-12-02: Check it again keeps the person's own resume (local, unreleased)

- A signed-in "check it again" on an account with no stored profile checked the resume against nothing, signed that, and handed the empty source back to the page. Every later save then asked the person to defend every line of the resume they brought, and the list grew. The recheck now reads the person's words from the newest version the server itself saved as verified for the same run. It never reads them from the request, never from another run and never from an unverified version.
- A version already saved with an empty source no longer hides the older good one, so a run that hit this can recover on its next check.
- After independent review: a saved version is used only when its receipt was signed for this run and over exactly the words it stores, and only under the record choice it was saved under (the words are used as stored, never filtered again). If the history cannot be read the check fails with a retry message and signs nothing. A profile holding a goal and no resume no longer hides the run's saved resume. The newest version is read first; the history only when needed.
- After a second review round: the record choice is proven from the words themselves (holding back record lines under the choice in force must take nothing more out), since the label on a saved version is not covered by its receipt. A saved version supplies the run's documents and kind only when its receipt names the run. A profile with a goal and no resume plus unreadable history fails with a retry message. A version carrying the resume is preferred over a newer one carrying only a goal. A history read cut short at its cap is treated as unreadable.
- After a third review round: the saved words must open the way a fresh source under the current choice opens (the resume, then that choice's stand-in employer block or none), so state-built and facility-built words are never swapped. Under a choice that keeps record lines the fullest saved resume wins. "No version" is checked against "the version table cannot be read" before anything is signed.
- After a fourth review round: the signed receipt now names the record choice its words were built under, from the writer and from a signed-in recheck, and recovery needs that choice to match. An older receipt with no named choice is used under the facility or state choice only when the resume still holds a record line. Known cost: a person on one of those two choices with an older receipt and a resume that never held a record line is not recovered until their next writer run.
- A Forge build's mark that each unchanged job was already checked against the person's page now survives a recheck, so "Is this job right?" cards no longer come back on jobs that did not change. The mark is read from the server's verified version, never from the request, and a changed job still asks.
- Not in this change: an account with no stored profile and no verified version for the run still gets the strict check against nothing.
- No schema migration or production change in this local build.

## 2026-11-12: Spanish version of the Forge (local, unreleased)

- One site language, English or Spanish, chosen with a switch in the Forge header, on the sign-in page, in Settings (Language / Idioma) and in the t.ROY panel. It lives in a cookie for everyone and in the account for a signed-in person. Existing links keep working: nothing moves to a new URL.
- Every Forge screen on the participant path reads in Spanish: the front door, the first choice, the resume intake and guided build, goals and preferences, the story and support questions, the build screen, the finish page with its cards and the explain-every-line step, the quick rewrite and the free check, and the t.ROY chat around them. t.ROY answers in Spanish on those screens, signed in or not.
- Resumes and cover letters stay in English. The checks that keep a page true are unchanged and still read English wording; a person writing their history in Spanish is told so and can ask t.ROY to help put it into plain English, adding nothing.
- Spanish record words (cárcel, correccional, libertad condicional, penitenciaría and the like) are now held off the page the way their English counterparts are.
- Catalog tests pin that every English line has a Spanish line with the same arguments and that every key a screen asks for exists.
- No schema migration or production change in this local build.

## 2026-10-24: Check and finish reads what the person already gave (local, unreleased)

- Check and finish reads the person's confirmed Master Draft details fresh on every check, in their own field, never in their saved words and never carried into a copy. A detail clears a claim only under the job it names, or in a letter sentence that names no other employer.
- Lines of the person's other finished resumes are "checked once": a card on such a line says where it was finished and asks them to confirm it stands here. They never clear a card by themselves. A resume counts only when its newest version is finished, and a job block about the record is left out whole.
- A skills term is read as a kind of work: the person's own explicit claim of the same family covers it, and handing out work counts as delegation only when the person is the one doing it. A word nothing supports is named on the card, with the unconfirmed Master Draft detail that would settle it.
- The evidence override respects the second check's reason: never a number, result, title or employer, never a supported fragment of a longer line, and dates only in a sentence that names that one employer. Its rewrite never drops a line the override cleared.
- Cutting one skill takes off only that item and keeps the line's separators. A second-check claim on no line of the page never blocks; on one line, that line is the card; on several, it stays in the general list.
- "You chose to leave this line out" appears only for a cut made on that page. A Tailor result no longer carries its parent's cut answers.
- A fix t.ROY could not draft says so on the card, naming only the buttons the card shows.
- No schema migration or production change in this local build.

## 2026-10-23: Refinery orientation and work feedback (local, unreleased)

- Teach the application process through twelve resumable tour chapters and eight settings lessons linked to real controls.
- Offer an optional server-scored orientation check. Passing grants one-time guided tailoring and application access with a confirmed receipt and celebration. Existing access, paid features, spending controls and career milestones remain separate.
- Replace generic spinning and chat-dot placeholders with reusable t.ROY task illustrations and a compact particle mark. Respect reduced motion, explicit pause and background tabs.
- Generate voice interview feedback independently of transcript retention, accept current and legacy transcript events, allow a bounded final capture window, and retain answers for visible retries. Remember deliberate saving-off choices and expose persistence failures.
- Freeze interview report context and saving choices at Start, prevent a failed saved startup from carrying its session identity into a later private practice, and stop a late microphone stream after navigation.
- No schema migration or production change in this local build.

## 2026-10-23: Participant ideas (local, unreleased)

- Extend Share an idea with a broader invitation, optional contact permission, and owner-controlled preference changes.
- Track received, exploring, next step, and closed in the existing admin inbox, with a visible update required for progress changes.
- Keep contact permission separate from publication and introductions. Include support submissions in data export and deletion.
- Reuse the existing support store; no migration required.

# Changelog

A dated, high-level history of what shipped, built from the commit log. Product facts only.

## Unreleased: Search choices and guided access

- Share explicit job-search filters and saved lane choices between Job Board and the coach. Preserve source pay periods, unknown fields and bounded result counts; retries keep the chosen search constraints.
- Open a sourced work-direction explorer from the job-search invitation, with explicit lane selection before searching current openings.
- Show guided stages and earned access in navigation and Overview. Preserve urgent practice, support and existing access, with routine early unlocks and consented requests for owner review.
- Add modest starter AI allowances, durable milestones, capped bonuses and owner policy controls. Track retries and failed calls without inventing zero provider cost, and keep role and paid-access boundaries separate.

## Unreleased: Guided Refinery workspace

- Organize participant navigation into six destinations with a shared goal, document and next action. Keep resume versions in creation order and make additional career directions optional lanes.
- Introduce a skippable, resumable t.ROY tour with keyboard support, reduced motion, a small illustrative celebration and the next action from saved work.
- Preserve the selected application through interview practice and keep interview invitations visible after returning to Overview. Distinguish submitted snapshots from editable resumes.
- Strengthen supported duty wording without inventing responsibility, and retain disclosure choices through final wording cleanup.
- Use evidence-specific directory labels and focused coaching for employment, independent work, trades, creative records and CVs. Keep omitted records outside the coach's visible-document context.

## Unreleased: Forge return, writing and Refinery fit

- Keep returning users in unfinished Forge work instead of routing them away merely because they chose a task. Refresh verified sign-in claims before continuing to saved work.
- Recognize split title/date and employer rows in uploaded resumes. Preserve actual responsibility, work headings and substantive summary and skills sections during cleanup; make length cuts an explicit choice.
- Lead with the professional story and visible skills, explain Forge and Refinery at entry, and focus the real analysis and writing stages without replaying the same walkthrough. Offer an optional, dismissible honest-review invitation with saved work intact.
- Keep detailed hurdle coaching in Refinery. Save personal job exclusions through owner-scoped access and apply them after shared search caching, including coach searches.

## Unreleased: Accounts, current directory evidence and contextual assistance

- Require an account for full Forge work while preserving public checks and the existing Mini Forge flow. Keep the selected lane, application and submitted document together through practice and follow-up.
- Check source-grounded story claims before showing them as verified. Queue finished document packages durably, retain the exact revision across retries and keep failed delivery recoverable.
- Share bounded, current employer and support publications across app tools, preserve sources and expiry, and save selected resources with owner access checks. Collect deduplicated coverage requests for review.
- Give the assistant validated selected-work context, direct evidence tools, confirmed correction and resource actions, scoped staff drafts and owner operational reads. Keep phone chat within the page flow.
- Open /walkthrough with a guided tour that plays on its own: a camera frames each point on the real screens, a spotlight and cursor show what matters, captions stay up long enough to read, and the viewer can pause, step or jump chapters. Then rebuild the rest of the page as chapters the visitor scrolls: the idea, the Forge with a before and after, the real record choice card running on a sample page, every Refinery tool, employers and local help, and the program view. Screens are current captures, each dated.
- Account for complete AI operations, retries, verification and voice estimates. Distinguish missing prices and usage from zero cost; expose owner policy controls without seeding new allowances.

## Unreleased: Forge and Refinery review repairs

- Ask for the person's direction and missed work before Forge writing; lead the results with a source-grounded story. Let t.ROY propose line fixes with before/after review, while keeping AI wording outside the person's source facts.
- Keep the actual job-listing provider on saved applications and their posting snapshots, including jobs saved through t.ROY. Record the contributing providers in the search decision log.
- Preserve the active Neon Auth role's existing temporary database access when the resource directory migration removes that access from the app role; record the grant for rollback and check the role boundary before applying it.
- Check suggested interview wording against the person's source before showing it. Preserve skills that their own work history explicitly supports when an automated list check misses them.
- End interview practice with specific, validated feedback; keep answers available when feedback fails. Keep tailoring dates and source evidence intact, distinguish unavailable job providers from zero matches, and keep dashboard career cards readable on phones.
- Recognize already supplied school credentials in plain sentences, keep ordinary letter contractions and employer placeholders out of factual-warning cards, and display resume text while fonts load.
- Keep cover letters proportional to the supplied facts, check ordinary duty and character claims, and preserve supported customer-service duties without losing qualifiers.
- Identify t.ROY as an AI career coach throughout the interface. Align urgent-task guidance and navigation with available tools; remove unsupported outcome and therapeutic claims.
- Show saved-work loading failures with a retry. Keep closed mobile navigation out of keyboard focus, retry sign-out once when the session remains, and clear personal browser work only after confirmation.
- Require completed truth checks before marking documents finished. Check factual claims inside polite letter sentences, keep rewording tied to the correct job, and reassess older saved versions before export or attachment.
- Recover partial saves without losing the corrected version, and protect newer editor changes from delayed writes.
- Open interview practice without a resume prerequisite. Carry a pasted posting into Tailor, retain unfinished quick-build fields, and remember the selected document in each lane.
- Show checked resume changes while remaining document checks finish. Keep failed generation and sign-out attempts retryable, and improve keyboard focus and mobile success screens.

## 2026-10 One finished resume, everywhere (saved revisions)

- A finished resume is now saved on the server as a revision: the resume and letter text, the
  person's confirmations (skills they kept, credentials they confirmed in their own words, their
  answers about each line, title and scope answers), the checker version, and a status the server
  works out itself. Owner only under row-level security (read, add, delete; never edited), in
  export and delete-my-data. Migration 081.
- Draft or finished is decided on the server, never by the page: the same finish gate with all of
  the evidence, the cover letter included, plus the real page count from the renderer. An ordinary
  resume over two pages (or over the person's one-page choice) stays a draft, and the person picks
  which lines to cut; nothing comes off by itself. CVs, artist and performer resumes keep their own
  length rules.
- Every download, print, the letter, the package email and quick-apply now take a revision. Text
  sent without one is always marked DRAFT. Drafts can still be downloaded, marked. Quick-apply
  attaches a finished revision, or a draft only when the person chooses it, and records which.
- Signed in, the finish page saves each change and says "Saved to your account" only after the
  server answers, with Try again when it does not. A new browser opens the same saved version.
- The automatic email sends the saved revision as attached PDF and Word files, once per version, and
  says on the page when it did not send and why.

## 2026-10 Record check (a separate, consented step)

- A new Refinery step helps a person work out which official sources to check for a job or license
  they want, using their record in their own words, the state and the job. It gives a checklist of
  where to look and questions to ask the board, never a ruling, and says it is not legal advice.
- The AI only picks items, by id, from a dated source list and a fixed question bank in the repo.
  Every line the person sees is written by us, apart from the job and any link the person typed
  themselves; the AI's own words are never shown or stored. If it
  picks nothing usable, or takes longer than 20 seconds, the person gets a fixed plain checklist.
- It has its own yes: a ticked box, stored with the time and wording version, that can be taken back.
  Taking it back deletes every saved checklist in the same database transaction. Staff working in
  someone's account cannot say yes, and every write must come from the app's own pages.
- Only those three typed fields are sent, to Anthropic only (no fallback provider). A saved checklist
  keeps the state, the picked items and the date. The job and the record are kept only if the person
  also ticks "Keep what I typed". Saved checklists are encrypted in the app, owner only under
  row-level security (the app role can read, add and delete, never edit), capped at 50 per person,
  included in export and delete-my-data, and never shareable with a program. The decision log gets
  counts only; partner usage for this step is counted without the person's id.
- Links come only from the dated source list (Montana, Wisconsin, Michigan, Missouri, Ohio and
  federal), each labeled "verify before relying"; unverified entries are never shown.
  Migration 080.

## 2026-10 Employer directory: Tier 3 working agreements

- An employer that works with Steel Man to get people hired can now be recorded as Tier 3: a working
  agreement on top of a confirmed relationship, with a receiving contact at the employer and dated
  activity (referrals, applications, hires, check-ins, counts only, never anything about a person).
  Tier 3 holds only while there is activity on schedule, the relationship is confirmed and the contact
  is reachable; otherwise it drops back by itself. A new internal view gives each marked place its tier
  and the day it falls due. Migration 071; `verify:directory` tests it.

## 2026-10 Employer directory: vouches through a partner

- A relationship with an employer can now run through a named outside partner, such as a workforce
  office or a reentry job developer. When that partner confirms it places people with the employer, the
  mark becomes Certain while the relationship is confirmed on schedule, and drops back by itself when it
  lapses. The partner must be a partner organization or a government body, never another employer.
  Migration 070; `verify:directory` tests it.

## 2026-10 Employer directory: weak evidence never marks

- An employer now earns the "Hires people with records" mark only when the evidence behind it is at
  least Likely (a dated A or B source). Before, an independent employer's own policy could mark its
  place from a weaker source. Weak (Guessing) evidence is also kept out of the public evidence feed.
  Migration 069; `verify:directory` tests both rules.

## 2026-10 Security maintenance

- Forge and Refinery moved from Next.js 14 to Next.js 15.5 and React 19. Next.js 14 no longer
  receives security fixes; the upgrade closes the framework advisories that were only fixed in 15.
  Request data (cookies, headers, page parameters) is now read asynchronously, as Next.js 15
  requires. No product behavior changed.
- Non-major dependency updates closed the high-severity advisories that had a same-major fix.

## 2026-10 -- Privacy hardening: shared computers, IP counts, AI records, analytics

- The Forge has a "Clear this computer" button in the header and a "Done, clear this computer"
  panel on the results page. It erases the site's browser storage and signs out. A Forge run
  left untouched for 24 hours is erased the next time the Forge loads.
- Per-IP abuse counts store a keyed HMAC of the address that changes every day, never the raw
  IP. A daily cron deletes usage counts older than 30 days and any leftover raw-IP rows.
- Every AI decision record now carries the user id when signed in, so "delete my data" removes
  it, and record notes no longer include job titles, companies, locations or roles a person typed.
- AI decision records now keep a keyed fingerprint of the input (an HMAC made with a server
  secret, 32 characters) instead of a plain 16 character hash, so a short input such as a job
  title cannot be recovered by guessing. Older records keep their old value.
- Analytics stay off the Vault documents page and `/access` invitation links (which carry a code
  and names), GA's opt-out flag blocks history page views on excluded pages, and Vercel events
  drop query strings. The Security & Privacy page caveats were updated to match.

## 2026-10 -- Privacy page matches the code

- The Security & Privacy page now says what anonymous use leaves behind (IP-based abuse counts,
  short AI records that can include a job title, work saved in the browser), names OpenAI's role
  in resume reading and as Claude's fallback, and drops claims the code did not support
  ("nothing is stored", "every AI interaction is logged", a US-only hosting line). The false
  phrases were added to the banned-claims check.

## 2026-09 -- Organization workspace, database-enforced boundaries, tablet package

- Organization boundaries moved into the database: Postgres row-level security on membership,
  staff, assignments, notes, tasks, outcomes, sharing records and audit tables. The application
  connects as a restricted role that cannot bypass those rules.
- Owner-only row-level security on a participant's applications, resumes, profile, vault
  documents and progress events. Staff read shared items through restricted views that do not
  contain private job notes, pay, or disclosure plans.
- An isolation suite runs as the restricted role on every pull request. A lint fails the build
  when application code touches a protected table through an unscoped helper. A live health
  check reports whether the rules are enabled, forced and non-bypassable.
- Participant-controlled sharing (built; enabled for demonstration organizations only):
  participants choose what to share with their case manager, item by item, and can stop at any
  time. Participants can see who opened what, and when. Disclosure plans, interview practice
  and stored documents stay private, and no program can require them.
- Staff workspace (built; enabled for demonstration organizations only): a work queue grouped
  by reason, caseload with filters, saved views and bulk assignment, versioned notes, tasks,
  job suggestions and comments beside shared documents, outcomes with retention check-ins,
  an organization chart with per-person access, staff invitations, and a funder export in
  which every figure says what it was counted over.
- Joining an organization now asks one plain question, once: may the organization see your
  progress? Yes sets the same sharing consent as the Settings switch and is recorded with the
  wording shown. "Not now" sends nothing. Not asked where a program requires sharing, of staff,
  or of anyone who already chose.
- The organization console tells a staff member with an empty list why it is empty and who to
  ask, and gives owners and admins the per-person "See everyone" switch on the main console.
  The default is unchanged: staff see only their own caseload until an admin decides otherwise.
- The join question, the Settings switch and the "Who Can See Your Data" section of the
  security page now say the same thing in the same plain words: what staff see when progress
  is shared, what can be shared one item at a time, and what no program can read. The Settings
  switch records its own wording version with each yes.
- Team & access: a line of help text showed raw escape codes instead of quote marks. Fixed.
- Platform administrator rights can no longer be granted by the application. Changes to who
  can see what are recorded in an append-only trail written by the database.
- Organization-side assistant: answers to staff are generated whole and checked against the
  organization's actual figures before they appear.
- Job search runs three providers concurrently. The truth gate names every ambiguity. ATS
  scorecard with one-click fixes. One-or-two-page rule enforced where the resume is printed.
- Forge Tablet: an offline SCORM package for in-facility learning systems, with a containment
  scanner, a printable resume, and a carry-out code that restores the work outside.
- Security sweep: partner landing pages read organization names from the database (no access
  codes in the source); the Forge package email requires a same-site request, sends only to a
  signed-in person's own address, and is capped per address and per connection each day, with an
  optional bot check; the public database health check returns only its verdict.

## 2026-08 -- Refinery revision, account security, hardening

- Refinery final execution plan, Phases 0-8: server-resolved approvals, an artifact revision
  model with provenance, consent enforcement, secure storage with encryption and a data
  lifecycle, lossless resume intake with fail-closed grounding, a job-posting snapshot with
  honest apply links, Settings and accessibility work, and a single Help and Feedback path.
- Materials and Vault as a long-term document home, a page-fit engine for DOCX output, and
  encrypted practice transcripts.
- Apply loop: find saved jobs, tailor, apply, move to the next job. Tailoring never downgrades
  a human-approved, lockable baseline. Tailoring can fetch the real posting from a pasted URL.
- Account security: hardened self-service passwords, two-factor authentication (TOTP) with
  backup codes, required for administrators, new-device sign-in alerts, active-device list
  with revoke, and a workspace switcher for people with two roles.
- Security fixes: redirect re-validation in job-posting fetch (SSRF), an account-takeover path
  in the invite registration form, server-side consent enforcement for disclosure processing,
  spend controls on the unauthenticated Forge path, and a cross-user browser storage bleed.
- Versioned Terms, Privacy and AI-consent at registration. Complete delete and export.
- The assistant gained tools: take the person to the right screen, highlight an element,
  report live status, escalate a message to a human. Optional Google sign-in and Turnstile.
- Fair-chance employer flag restricted to exact matches in a verified employer table.
  `apps/web` and `services/worker` archived as inactive.

## 2026-07 -- Hand-Forged Terminal design system

- Design system ported into the consumer app and applied across every Refinery surface.

## 2026-06 -- Truth gate, journey intelligence, first cohort readiness

- Truth gate: evidence-only generation enforced in every resume and cover-letter lane.
- Structured base-resume builder in The Forge with bullet evidence, a parser preview, and
  the rename of the Resume Builder to the Application Tailor.
- Central tiered AI model router, Anthropic primary with OpenAI failover, a skills library for
  the assistant with a deterministic delivery probe, and a cited web-search tool for the coach.
- Seven-stage journey with progress bar, progressive tool unlocks, disclosure planning with
  "coaching, not legal advice" on every output, text and live-voice interview practice,
  a follow-up message generator, and unified PDF export.
- Verified fair-chance employer directory and a Department of Labor job-data fallback.
- Cohort seat codes with code-aware usage limits, a consent-gated partner cohort view, a true
  password reset flow, a system health panel, and a cinematic product walkthrough.

## 2026-02 to 2026-05 -- Foundation

- Career-intake pipeline: staged analysis and parallel artifact generators behind a queue.
- Consumer app: The Forge (free, no login), The Refinery (authenticated), access control and
  tiered rate limits, and the page assistant, later named t.ROY.
- Rule set early and kept: incarceration never appears on paper. Resume workspace with live
  preview, a research-backed context library, security audit fixes and auth rate limiting.
