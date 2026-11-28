/** Cron heartbeats and the counts used by the public operations monitor. */
import { query } from "./db";

export const cronIntervalHours = {
  "deletion-retry": 1,
  "voice-reconcile": 1,
  "sync-tracking": 24,
  "purge-ai-usage": 24,
  "purge-auth-rate-limits": 24,
  "purge-tablet-sessions": 24,
  "account-retention": 24,
} as const;
type Job = keyof typeof cronIntervalHours;

export async function recordCronRun(job: Job, ok: boolean) {
  try {
    await query("INSERT INTO cron_run(job, ok, note) VALUES ($1, $2, $3)", [job, ok, ok ? null : "job_error"]);
  } catch {
    console.error("[cron] heartbeat unavailable", job);
  }
}

export async function purgeCronRuns() {
  try {
    await query("DELETE FROM cron_run WHERE ran_at < now() - interval '30 days'");
  } catch {
    console.error("[cron] heartbeat history purge unavailable");
  }
}

export function summarizeOps(ages: Record<string, number | null>, stuckDeletions: number, failedRuns24h: number) {
  const jobs = Object.entries(cronIntervalHours).map(([job, intervalHours]) => {
    const secondsSinceOk = ages[job] ?? null;
    return { job, intervalHours, secondsSinceOk,
      stale: secondsSinceOk === null || secondsSinceOk >= 2 * intervalHours * 3600 };
  });
  return { ok: stuckDeletions === 0 && jobs.every(job => !job.stale), jobs, stuckDeletions, failedRuns24h };
}

export async function getOpsHealth() {
  const [row] = await query<{ ages: Record<string, number> | null; stuck: number; failures: number }>(`
    SELECT (SELECT jsonb_object_agg(job, age) FROM (
             SELECT job, floor(extract(epoch FROM now() - max(ran_at))) AS age
             FROM cron_run WHERE ok GROUP BY job) AS latest) AS ages,
           (SELECT count(*)::int FROM deletion_task WHERE status = 'pending'
             AND created_at < now() - interval '2 hours') AS stuck,
           (SELECT count(*)::int FROM cron_run WHERE NOT ok
             AND ran_at >= now() - interval '24 hours') AS failures`);
  return summarizeOps(row.ages ?? {}, row.stuck, row.failures);
}
