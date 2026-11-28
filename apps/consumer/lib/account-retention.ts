/** Daily inactive-account decisions. Only live mode can reach the mailer or eraser. */
import { createHash } from "node:crypto";
import { databaseErrorCode, eraseUserData, query } from "@crucible/core";
import { parsePartnerPreAuth } from "./partner-pre-auth";
import { sendSecurityEmail } from "./security-email";

type Action = "warn" | "delete";
type Candidate = { id: string; action: Action };
type Counts = { wouldWarn: number; wouldDelete: number; unknown: number; excluded: number };
type WarningCopy = Parameters<typeof sendSecurityEmail>[1];

// TODO(Troy copy): supply the approved subject, plain text and HTML together.
// An unset template stops live processing before it can contact anyone.
const approvedWarning: WarningCopy | null = null;

const eligibility = "public.smr_retention_action(u, $1::text[])";
export function retentionOperations(sql = query, send = sendSecurityEmail, eraseAccount = eraseUserData) {
  return {
    async counts(protectedEmails: string[]) {
      const [counts] = await sql<Counts>(`WITH decisions AS MATERIALIZED (
        SELECT ${eligibility} AS action FROM users u)
        SELECT count(*) FILTER (WHERE action = 'warn')::int AS "wouldWarn",
               count(*) FILTER (WHERE action = 'delete')::int AS "wouldDelete",
               count(*) FILTER (WHERE action = 'unknown')::int AS unknown,
               count(*) FILTER (WHERE action = 'excluded')::int AS excluded FROM decisions`, [protectedEmails]);
      return counts;
    },
    async candidates(protectedEmails: string[]) {
      return sql<Candidate>(`WITH decisions AS MATERIALIZED (
        SELECT id, retention_claimed_at, retention_last_activity_at, ${eligibility} AS action FROM users u)
        SELECT id, action FROM decisions WHERE action IN ('warn', 'delete')
          AND (retention_claimed_at IS NULL OR retention_claimed_at < now() - interval '10 minutes')
        ORDER BY retention_claimed_at NULLS FIRST, retention_last_activity_at, id LIMIT 50`, [protectedEmails]);
    },
    async warn(id: string, protectedEmails: string[], copy: WarningCopy) {
      const [claim] = await sql<{ token: string; email: string; activity: string }>(`
        UPDATE users u SET retention_warning_claim = gen_random_uuid(), retention_claimed_at = now()
        WHERE id = $2 AND ${eligibility} = 'warn'
          AND (retention_claimed_at IS NULL OR retention_claimed_at < now() - interval '10 minutes')
        RETURNING retention_warning_claim AS token, email, retention_last_activity_at::text AS activity`, [protectedEmails, id]);
      if (!claim) return false;
      // A retry after provider acceptance uses the same key for this inbox and
      // inactivity episode. Only confirmed acceptance starts the 30-day clock.
      const key = createHash("sha256").update(JSON.stringify([id, claim.email, claim.activity])).digest("hex");
      const receipt = await send(claim.email, copy, `retention-${key}`);
      if (!receipt) throw new Error("Warning acceptance unavailable");
      const rows = await sql(`UPDATE users u SET retention_warned_at = clock_timestamp(),
        retention_claimed_at = NULL, retention_warning_claim = NULL
        WHERE id = $2 AND retention_warning_claim = $3 AND email = $4
          AND ${eligibility} = 'warn' RETURNING id`, [protectedEmails, id, claim.token, claim.email]);
      return rows.length === 1;
    },
    async erase(id: string, protectedEmails: string[]) {
      try {
        await eraseAccount(id, "retention", protectedEmails);
        return true;
      } catch (error) {
        if ((error as { code?: string }).code === "P0R01") return false;
        // Keep a permanently failing erase from occupying the front of every batch.
        await sql("UPDATE users SET retention_claimed_at = now() WHERE id = $1", [id]);
        throw error;
      }
    },
  };
}

export async function runAccountRetention(mode: string | undefined, operations = retentionOperations(),
  copy: WarningCopy | null = approvedWarning) {
  if (mode !== "dry_run" && mode !== "live") return { mode: "off" };
  const protectedEmails = parsePartnerPreAuth(process.env.PARTNER_PRE_AUTH).emails;
  if (mode === "dry_run") return { mode, ...await operations.counts(protectedEmails) };
  if (!copy) throw new Error("Retention warning copy awaits approval");

  const deadline = Date.now() + 45_000;
  let warned = 0, deleted = 0;
  let failureCode: string | undefined;
  for (const row of await operations.candidates(protectedEmails)) {
    if (Date.now() >= deadline) break;
    try {
      if (row.action === "warn") {
        if (await operations.warn(row.id, protectedEmails, copy)) warned++;
      } else if (row.action === "delete" && await operations.erase(row.id, protectedEmails)) {
        deleted++;
      }
    } catch (error) {
      // Continue the other accounts. Never log a recipient, user id or provider response.
      failureCode ??= databaseErrorCode(error);
    }
  }
  if (failureCode) throw Object.assign(new Error("Retention batch had failed operations"), { code: failureCode });
  return { mode, warned, deleted };
}
