/**
 * Application Tracker API
 *
 * CRUD for job applications. Auth required.
 * GET  — list user's applications (optional ?status= filter)
 * POST — create or update an application
 */

import { NextResponse } from "next/server";
import { effectiveAuth as auth } from "@/lib/effective-auth";
import { appliedAtOnCreate, appliedAtOnStatusChange } from "@/lib/application-applied-date";

export const maxDuration = 10;

const VALID_STATUSES = [
  "saved",
  "applied",
  "heard_back",
  "interviewing",
  "offered",
  "declined",
  "rejected",
];

// ─── GET: List applications ─────────────────────────────────────────────────

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { queryAsUser } = await import("@crucible/core");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");

    let sql = `SELECT * FROM job_application WHERE user_id = $1`;
    const params: unknown[] = [session.user.id];

    if (status && VALID_STATUSES.includes(status)) {
      sql += ` AND status = $2`;
      params.push(status);
    }

    sql += ` ORDER BY status_updated_at DESC`;

    // job_application is row-level protected (owner only). This SQL is built in
    // a variable, which the protected-table lint cannot see into, so it is
    // marked here by hand: read AS the person or the list comes back empty.
    const rows = await queryAsUser(session.user.id, sql, params);
    return NextResponse.json({ applications: rows });
  } catch (error) {
    console.error("Applications GET error:", error);
    return NextResponse.json({ error: "Could not load applications. Try again." }, { status: 503 });
  }
}

// ─── POST: Create or update application ─────────────────────────────────────

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength && parseInt(contentLength) > 100_000) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }

  try {
    const body = await request.json();
    const { queryAsUser, insertAsUser, getOneAsUser, invalidateNextStep, recordStatusEvent, buildJdSnapshot } = await import("@crucible/core");

    // Update existing application
    if (body.id && body.status) {
      if (!VALID_STATUSES.includes(body.status)) {
        return NextResponse.json(
          { error: "Invalid status" },
          { status: 400 }
        );
      }

      const existing = await getOneAsUser<{ id: string; status: string }>(session.user.id, 
        `SELECT id, status FROM job_application WHERE id = $1 AND user_id = $2`,
        [body.id, session.user.id]
      );

      if (!existing) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      const previousStatus = existing.status;

      const sets: string[] = [
        `status = $1`,
        `status_updated_at = NOW()`,
        `updated_at = NOW()`,
      ];
      const params: unknown[] = [body.status];
      let paramIdx = 2;

      // A job moved straight from saved to a later stage gets a date too
      // (lib/application-applied-date.ts). Moving to a later stage never
      // moves a date the job already has.
      const appliedAtSet = appliedAtOnStatusChange(body.status, body.applied_at, previousStatus);
      if (appliedAtSet) sets.push(appliedAtSet);
      if (body.notes !== undefined) {
        sets.push(`notes = $${paramIdx}`);
        params.push(body.notes);
        paramIdx++;
      }
      if (body.follow_up_at !== undefined) {
        sets.push(`follow_up_at = $${paramIdx}`);
        params.push(body.follow_up_at);
        paramIdx++;
      }

      params.push(body.id);
      params.push(session.user.id);

      const rows = await queryAsUser(session.user.id, 
        `UPDATE job_application SET ${sets.join(", ")} WHERE id = $${paramIdx} AND user_id = $${paramIdx + 1} RETURNING *`,
        params
      );

      // Status / follow-up changes move the journey (Stage 6) -- recompute.
      await invalidateNextStep(session.user.id).catch(() => {});

      // Phase 1A: append to the append-only status ledger, but only when the
      // status actually changed. Non-fatal -- the update already succeeded.
      if (body.status !== previousStatus) {
        await recordStatusEvent(session.user.id, body.id, previousStatus, body.status).catch(
          (err: unknown) => console.error("recordStatusEvent error:", err)
        );
      }

      return NextResponse.json({ application: rows[0] });
    }

    // Create new application
    if (!body.job_title || !body.company) {
      return NextResponse.json(
        { error: "job_title and company are required" },
        { status: 400 }
      );
    }

    // Phase 3.2: persist the BEST available JD as a single snapshot with
    // provenance. fullText prefers the caller's unbounded jdFullText (board
    // save now sends full_description; the Tailor sends the pasted/fetched
    // text) and falls back to the legacy truncated `description`. Never blocks
    // the save -- a snapshot-build failure leaves the columns null.
    let jdSnapshot: Record<string, unknown> = {};
    try {
      jdSnapshot = { ...buildJdSnapshot({
        fullText: body.jdFullText || body.description || null,
        excerptSource: body.description || null,
        sourceUrl: body.jdSourceUrl || body.apply_url || null,
        provider: body.jdSourceProvider || body.source || null,
        fetchedAt: body.jdFetchedAt || null,
      }) };
    } catch (err) {
      console.error("buildJdSnapshot error (non-fatal):", err);
      jdSnapshot = {};
    }

    // Backfill the JD snapshot onto an existing application when this save
    // carries a fuller JD than what is stored -- a job saved before Phase 3.2
    // (null jd_full_text), or a re-tailor that pasted the full posting over a
    // board row's short blurb. Only overwrites when strictly longer, so a
    // later thin save never clobbers a good snapshot. Non-fatal.
    const backfillJdSnapshot = async (appId: string) => {
      const newLen =
        typeof jdSnapshot.jd_full_text === "string" ? jdSnapshot.jd_full_text.length : 0;
      if (newLen === 0) return;
      try {
        await queryAsUser(session.user.id, 
          `UPDATE job_application
             SET jd_full_text = $2, jd_excerpt = $3, jd_source_url = COALESCE($4, jd_source_url),
                 jd_source_provider = COALESCE($5, jd_source_provider), jd_fetched_at = COALESCE($6, jd_fetched_at),
                 jd_hash = $7, jd_truncated = $8, updated_at = now()
           WHERE id = $1 AND user_id = $9
             AND COALESCE(length(jd_full_text), 0) < $10`,
          [
            appId,
            jdSnapshot.jd_full_text, jdSnapshot.jd_excerpt, jdSnapshot.jd_source_url,
            jdSnapshot.jd_source_provider, jdSnapshot.jd_fetched_at, jdSnapshot.jd_hash,
            jdSnapshot.jd_truncated ?? false, session.user.id, newLen,
          ]
        );
      } catch (err) {
        console.error("JD snapshot backfill error (non-fatal):", err);
      }
    };

    // Dedup: same source_id already saved (board jobs carry a stable source_id)...
    if (body.source_id) {
      const existing = await getOneAsUser<{ id: string; status: string }>(session.user.id, 
        `SELECT id, status FROM job_application WHERE user_id = $1 AND source_id = $2`,
        [session.user.id, body.source_id]
      );
      if (existing) {
        await backfillJdSnapshot(existing.id);
        return NextResponse.json({ application: existing, duplicate: true });
      }
    } else {
      // ...and dedup MANUAL re-runs (no source_id) on normalized title+company, so
      // tailoring the same typed job twice reuses the application instead of
      // spawning a duplicate + a second cover-letter artifact (Codex 11).
      const existing = await getOneAsUser<{ id: string; status: string }>(session.user.id, 
        `SELECT id, status FROM job_application
           WHERE user_id = $1
             AND LOWER(TRIM(job_title)) = LOWER(TRIM($2))
             AND LOWER(TRIM(company)) = LOWER(TRIM($3))
           ORDER BY status_updated_at DESC
           LIMIT 1`,
        [session.user.id, body.job_title, body.company]
      );
      if (existing) {
        await backfillJdSnapshot(existing.id);
        return NextResponse.json({ application: existing, duplicate: true });
      }
    }

    const row = await insertAsUser(session.user.id, "job_application", {
      user_id: session.user.id,
      job_title: body.job_title,
      company: body.company,
      location: body.location || null,
      salary: body.salary || null,
      description: body.description || null,
      employment_type: body.employment_type || null,
      source: body.source || "jsearch",
      source_id: body.source_id || null,
      apply_url: body.apply_url || null,
      employer_website: body.employer_website || null,
      status: body.status || "saved",
      status_updated_at: new Date().toISOString(),
      applied_at: appliedAtOnCreate(body.status, new Date().toISOString()),
      ...jdSnapshot,
    });

    // Saving a first target / applying advances the journey (Stage 2 -> 3, Stage 6) -- recompute.
    await invalidateNextStep(session.user.id).catch(() => {});

    // Phase 1A: the new row's initial status is the first ledger entry (no prior status).
    await recordStatusEvent(
      session.user.id,
      row.id as string,
      null,
      row.status as string
    ).catch((err: unknown) => console.error("recordStatusEvent error:", err));

    return NextResponse.json({ application: row }, { status: 201 });
  } catch (error) {
    console.error("Applications POST error:", error);
    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    );
  }
}
