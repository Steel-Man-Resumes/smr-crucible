/**
 * Who gets a fresh RLS self-test and who gets the cached one (Neon standard, X26, 2026-12-14).
 * The public monitor (UptimeRobot, every 5 minutes) used to run the database self-test on every
 * call, and 5 minutes is Neon's sleep timer, so the production database never slept. The monitor
 * now reads a result at most an hour old; a signed-in platform admin always gets a fresh run.
 * Pure, so it is unit tested.
 */
export const RLS_HEALTH_CACHE_SECONDS = 3600;

export async function rlsHealthFor<T>(
  isPlatformAdmin: boolean,
  fresh: () => Promise<T>,
  cached: () => Promise<T>
): Promise<T> {
  return isPlatformAdmin ? fresh() : cached();
}
