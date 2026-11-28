/** Account and data erasure. Both entry points use one owner-scoped transaction. */
import { databaseErrorCode, runAsUser } from "./db";
import { REVISION_DELETE_ALL_SQL, WRITER_RECEIPT_DELETE_ALL_SQL } from "./artifactRevision";
import { RECORD_CHECK_DELETE_ALL_SQL } from "./recordCheck";
import { LANE_FOCUS_DELETE_SQL } from "./laneFocus";
import { CONVERSATION_TABLES } from "./conversationStore";

type EraseMode = "data" | "account" | "retention";

export function eraseStatements(mode: EraseMode) {
  return [
    // The retention check raises before the first mutation. The row lock and
    // serializable snapshot last through the final delete and the R2 enqueue.
    mode === "retention" ? "SELECT public.smr_guard_retention_delete($1, $2)"
      : "SELECT id FROM users WHERE id = $1 FOR UPDATE",
    `WITH objects AS (
       DELETE FROM secure_object WHERE owner_user_id = $1 RETURNING bucket, object_key
     ) INSERT INTO deletion_task(user_id, target_kind, target_ref)
       SELECT $1, 'r2_object', bucket || '::' || object_key FROM objects`,
    REVISION_DELETE_ALL_SQL, WRITER_RECEIPT_DELETE_ALL_SQL,
    "DELETE FROM job_application WHERE user_id = $1",
    "DELETE FROM refinery_artifact WHERE user_id = $1",
    LANE_FOCUS_DELETE_SQL,
    "DELETE FROM progression_request WHERE user_id = $1",
    "DELETE FROM progression_grant WHERE user_id = $1",
    "DELETE FROM progression_account WHERE user_id = $1",
    "DELETE FROM career_lane WHERE user_id = $1",
    "DELETE FROM lane_tool_intro WHERE user_id = $1",
    "DELETE FROM practice_entry WHERE user_id = $1",
    "DELETE FROM decision_log WHERE user_id = $1",
    "DELETE FROM ai_usage WHERE user_id = $1",
    "DELETE FROM ai_operation WHERE user_id = $1",
    "DELETE FROM ai_token_usage WHERE user_id = $1",
    "DELETE FROM coach_conversation WHERE user_id = $1",
    "DELETE FROM support_request WHERE user_id = $1",
    ...Object.values(CONVERSATION_TABLES).map(({ session }) => `DELETE FROM ${session} WHERE owner_user_id = $1`),
    RECORD_CHECK_DELETE_ALL_SQL,
    "DELETE FROM forge_session WHERE user_id = $1",
    "DELETE FROM consumer_profile WHERE user_id = $1",
    "DELETE FROM user_progress_event WHERE user_id = $1",
    "DELETE FROM premium_access_request WHERE user_id = $1",
    `UPDATE tablet_session SET expires_at = now(), forge_output = NULL, forge_intake = '{}'::jsonb
       WHERE imported_by = $1`,
    "DELETE FROM forge_package_email_sent WHERE user_id = $1",
    "SELECT smr_leave_all_orgs($1::uuid)",
    ...(mode === "data" ? [
      `UPDATE users SET tier = 'client', ui_avatar = ui_avatar - 'photoAssetId' WHERE id = $1`,
    ] : [
      "DELETE FROM impersonation_session WHERE target_user_id = $1 OR admin_user_id = $1",
      // The uncorrelated scalar subquery draws one random UUID for the
      // account's entire history. No mapping from it to the account is stored.
      "UPDATE partner_usage_event SET user_id = (SELECT gen_random_uuid()) WHERE user_id = $1",
      "DELETE FROM resource_feedback WHERE user_id = $1",
      "DELETE FROM users WHERE id = $1",
    ]),
  ];
}

export async function eraseUserData(userId: string, mode: EraseMode, protectedEmails: string[] = []) {
  for (let attempt = 0; ; attempt++) {
    try {
      await runAsUser(userId, sql => eraseStatements(mode).map((statement, index) =>
        sql(statement, mode === "retention" && index === 0 ? [userId, protectedEmails] : [userId])
      ), { isolationLevel: "Serializable" });
      return;
    } catch (error) {
      if (databaseErrorCode(error) !== "40001" || attempt >= 2) throw error;
      // PostgreSQL aborted this transaction. Retry the guard and all writes
      // together against a fresh snapshot, with jitter between contenders.
      await new Promise(resolve => setTimeout(resolve, 15 + Math.random() * 30));
    }
  }
}
