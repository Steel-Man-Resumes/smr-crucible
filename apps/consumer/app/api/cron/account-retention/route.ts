/** Daily retention check. Unset mode is off. Every authorized run records a heartbeat. */
import { databaseErrorCode, recordCronRun } from "@crucible/core";
import { runAccountRetention } from "@/lib/account-retention";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runAccountRetention(process.env.RETENTION_PURGE_MODE);
    await recordCronRun("account-retention", true);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("[cron/account-retention] failed", databaseErrorCode(error));
    await recordCronRun("account-retention", false);
    return Response.json({ ok: false }, { status: 500 });
  }
}
