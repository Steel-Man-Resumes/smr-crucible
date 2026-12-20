/**
 * Resume Parse API Route
 *
 * Accepts file upload, extracts text (PDF/DOCX/image/OCR),
 * then parses structured profile data using GPT-6 Luna.
 *
 * Ported from smr-forge/app/api/parse/route.ts
 */

import { NextResponse } from "next/server";
import { OPENAI_LITE, openAIChatParams } from "@/lib/ai/models";
import { auth } from "@/auth";
import { forgeUserId } from "@/lib/session-policy";
import { extractTextFromBuffer } from "@/lib/text-extraction";
import { withRateLimit } from "@/lib/withRateLimit";
import { recordTokenUsage } from "@/lib/ai-usage-log";
import { RESUME_SOURCE_MAX, sliceWithWarn } from "@/lib/limits";
import { summaryInSource } from "@/lib/summary-source";
import { coverageForProfile } from "@/components/resume/resumeParsers";

export const maxDuration = 60;

// Ceiling on the structured-parse AI call. With OCR's own 25 s ceiling
// (lib/text-extraction.ts) the worst case stays under maxDuration, so the
// person gets an answer instead of a 504.
const AI_PARSE_TIMEOUT_MS = 20_000;

/** Largest PDF upload (security review 3a r5); photos and Word files keep 25 MB. */
const PDF_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

async function handlePost(request: Request) {
  try {
    // IP-rate-limited pre-auth Forge flow -- anonymous use is intentional (no
    // login wall before value). Attribute to a user when a session happens to exist.
    const session = await auth();
    // Never credited to a session that still owes its two-step code.
    const userId = forgeUserId(session);

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const pastedText = formData.get("text");

    if (!file && typeof pastedText !== "string") {
      return NextResponse.json(
        { error: "No file provided" },
        { status: 400 }
      );
    }

    let resumeText: string | null;
    let sourceName: string;

    if (file) {
      // File size limit: high enough for phone photos/scanned PDFs, still bounded
      // for serverless memory and OCR runtime.
      if (file.size > 25 * 1024 * 1024) {
        return NextResponse.json(
          { error: "File too large (max 25MB)" },
          { status: 413 }
        );
      }
      // A PDF is capped lower (security review 3a r5): pdf.js keeps decoded
      // data outside the extraction worker's heap limit, so its memory is
      // bounded by the pre-scan's caps plus the file itself. The largest real
      // resume PDF in the test set is 2.5 MB.
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (isPdf && file.size > PDF_MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "That PDF is too large (max 10MB). Save it again smaller, or paste the text instead." },
          { status: 413 }
        );
      }

      // Extract text from file
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      resumeText = await extractTextFromBuffer(buffer, file.name, file.type);
      sourceName = file.name;
    } else {
      // Pasted text path (incl. output copied from the user's own AI).
      // Strip common markdown so ChatGPT/Claude-formatted resumes parse clean.
      resumeText = String(pastedText)
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*\n]+)\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/```[a-z]*\n?/g, "")
        .replace(/^[-*+]\s+/gm, "- ")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
      sourceName = "pasted-text";
    }

    if (resumeText && resumeText.length > 50_000) {
      return NextResponse.json(
        { error: "Text content too large" },
        { status: 400 }
      );
    }

    if (!resumeText || resumeText.trim().length < 20) {
      return NextResponse.json(
        {
          error:
            "We couldn't read enough text from that file. Try a different format, or use our guided builder instead.",
        },
        { status: 422 }
      );
    }

    // Clean text: normalize unicode, standardize line breaks
    const cleanedText = resumeText
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013/g, "-")
      // An em dash in the person's own resume is theirs. It stays as they wrote it.
      .replace(/\u2026/g, "...")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\t/g, " ")
      .replace(/ {3,}/g, "  ")
      .replace(/\n{4,}/g, "\n\n\n")
      .trim();

    // Parse structured profile using GPT-6 Luna
    const parsedProfile = (await parseWithAI(cleanedText, userId)) as Record<string, any>;

    // Deterministic contact preservation (F5): the parser must not "normalize"
    // an email -- dropping the "+qasol" tag was the QA failure. If the AI's email
    // is not literally in the source text, restore the verbatim one (or null it),
    // never ship a silently altered address.
    if (typeof parsedProfile.email === "string" && parsedProfile.email) {
      if (!cleanedText.includes(parsedProfile.email)) {
        const found = cleanedText.match(/[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/i)?.[0];
        parsedProfile.email = found || null;
      }
    }

    // The summary must be the person's own words: keep it only if it is really in
    // the uploaded text (whitespace and case ignored), otherwise drop it.
    if (!summaryInSource(parsedProfile.summary, cleanedText)) parsedProfile.summary = null;

    // Lossless-intake signal (Phase 2.2): measure how much of the original
    // cleaned source the structured parse actually accounts for, and surface the
    // lines it missed so the client can show a review tray instead of silently
    // dropping them. Bounded so a huge document does not bloat the payload.
    const coverage = coverageForProfile(parsedProfile, cleanedText);

    return NextResponse.json({
      resumeText: cleanedText,
      profile: parsedProfile,
      charCount: cleanedText.length,
      fileName: sourceName,
      coverage,
    });
  } catch (error: any) {
    console.error("Parse error:", error);
    // A genuinely unreadable document (scanned/image-only PDF, unreadable photo)
    // is not a server fault -- return a friendly 422 and flag the guided builder
    // so the user is never dead-ended on a generic 500.
    if (error?.code === "UNREADABLE_DOCUMENT") {
      return NextResponse.json(
        {
          error:
            error.message ||
            "We couldn't read that file. Paste the text, or use our guided builder instead.",
          guided: true,
        },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { error: "Something went wrong. Please try again." },
      { status: 500 }
    );
  }
}

async function parseWithAI(
  text: string,
  userId: string | null | undefined
): Promise<Record<string, unknown>> {
  // Use OpenAI for structured extraction (cheaper, fast, reliable for parsing)
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    // If no OpenAI key, return raw text without structured parsing
    console.warn("OPENAI_API_KEY not set, skipping structured parsing");
    return { raw_text: text };
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(AI_PARSE_TIMEOUT_MS),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      ...openAIChatParams(OPENAI_LITE, 2000),
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You are a resume parser. Extract structured data from resume text.
Return a JSON object with:
{
  "full_name": string or null,
  "email": string or null,
  "phone": string or null,
  "city": string or null,
  "state": string or null,
  "work_history": [{ "company": string, "title": string, "start_date": string, "end_date": string, "bullets": string[] }],
  "education": [{ "institution": string, "credential": string, "field": string, "year": string }],
  "certifications": string[],
  "military": { "branch": string, "rank": string, "years": string } or null,
  "skills_mentioned": string[],
  "summary": string or null
}

RULES (this feeds a real resume, so a dropped or altered field is a failure):
1. CONTACT VERBATIM: copy email, phone, full_name, city, state EXACTLY as written, character for character. NEVER normalize, "clean up", correct, or drop any part. Keep an email's plus-tag ("name+tag@x.com" stays "name+tag@x.com"), keep the full phone, keep the exact spelling.
2. DATES: if a job shows dates, preserve start_date and end_date exactly as written (e.g. "2019", "Jan 2019", "2019-2022"). Do not drop or reformat them.
3. CITY/STATE: if the contact line shows a city and/or state, capture them. Do not leave them null when they are present.
4. EDUCATION is ONLY real schools, training programs, degrees, GEDs, or credentials. NEVER create an education entry from a section header ("ADDITIONAL", "SKILLS", "SUMMARY"), a narrative sentence, or a date fragment. If a line is not clearly a school/program/credential, leave it out.
5. Capture ALL skills, tools, and certifications mentioned. Do not omit them.
6. NEVER carry any mention of incarceration, prison, jail, parole, probation, "release", "reentry", or justice involvement into ANY field. Omit such phrases entirely; never turn them into an education entry, title, or bullet.
7. SUMMARY: if the resume has its own summary, profile or objective paragraph, copy it word for word into "summary". If it has none, use null. NEVER write or rewrite one.
8. Parse only what exists. Use null for missing fields. Do not infer or fabricate.`,
        },
        {
          role: "user",
          content: sliceWithWarn(text, RESUME_SOURCE_MAX, "parse.text"), // Limit input size (observable)
        },
      ],
    }),
  }).catch((err: any) => {
    // Timeout (AbortSignal) or network failure: same fallback as a non-200.
    console.error("OpenAI parse request failed:", err?.name || err);
    return null;
  });

  const failedUsage = () => recordTokenUsage("openai", OPENAI_LITE, { inputTokens: 0, outputTokens: 0 }, { userId, endpoint: "parse", usageMissing: true, outcome: "failed" });
  if (!response) { await failedUsage(); return { raw_text: text }; }

  if (!response.ok) {
    console.error("OpenAI parse failed:", response.status);
    await failedUsage();
    return { raw_text: text };
  }

  // The timeout also covers reading the body; a stall there falls back too.
  const data = await response.json().catch((err: any) => {
    console.error("OpenAI parse body failed:", err?.name || err);
    return null;
  });
  if (!data) { await failedUsage(); return { raw_text: text }; }

  {
    await recordTokenUsage(
      "openai",
      data.model || OPENAI_LITE,
      {
        inputTokens: (data.usage?.prompt_tokens ?? NaN) - (data.usage?.prompt_tokens_details?.cached_tokens ?? 0),
        cacheReadInputTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? NaN,
      },
      { userId, endpoint: "parse" }
    );
  }

  try {
    return JSON.parse(data.choices[0].message.content);
  } catch {
    return { raw_text: text };
  }
}

export const POST = withRateLimit(handlePost, { mode: "forge", endpoint: "parse" });
