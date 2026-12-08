/**
 * When a tracker row gets its applied date.
 *
 * The tracker stores `applied_at` as the moment the person marks a job as
 * applied. A saved job can also be moved straight to a later stage ("I got an
 * interview"), which skips that mark. Before 2026-12-08 such a row never got a
 * date, so it dropped off the printable job search record and the tracker had
 * no way to add one. A job only reaches a later stage by being applied to, so
 * the row now gets the day it was moved, unless it already has a date.
 */

/** Stages that come after applying. */
export const STAGES_AFTER_APPLIED = ["heard_back", "interviewing", "offered"] as const;

const afterApplied = (status: unknown): boolean =>
  typeof status === "string" && (STAGES_AFTER_APPLIED as readonly string[]).includes(status);

/**
 * The SET clause for `applied_at` when a row's status changes, or null to
 * leave the column alone.
 * - "applied": stamps now, as it always has (an `applied_at` in the request
 *   body leaves the column alone, also unchanged).
 * - a later stage: stamps now only when the row has no date yet. An existing
 *   date is never moved.
 * - saved, declined, rejected: never touched. Removing a saved job stores
 *   "rejected", and those were never applied to.
 */
export function appliedAtOnStatusChange(status: unknown, bodyAppliedAt: unknown): string | null {
  if (status === "applied") return bodyAppliedAt ? null : "applied_at = NOW()";
  if (afterApplied(status)) return "applied_at = COALESCE(applied_at, NOW())";
  return null;
}

/** The applied date for a new row: now for "applied" or a later stage, else null. */
export function appliedAtOnCreate(status: unknown, nowIso: string): string | null {
  return status === "applied" || afterApplied(status) ? nowIso : null;
}
