/** GET /api/health/ops. Public uptime bit, operational detail for a cron bearer or platform admin. */
import { getOpsHealth } from "@crucible/core";
import { checkAuthRateLimit, getClientIp } from "@/lib/auth-rate-limit";
import { requirePlatformAdmin } from "@/lib/org-guard";
import { opsHealthResponse } from "@/lib/ops-health-response";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return opsHealthResponse(request, {
    secret: process.env.CRON_SECRET,
    allowed: async () => (await checkAuthRateLimit(`ops-health:${getClientIp(request)}`,
      { maxRequests: 60, windowMs: 60_000 })).allowed,
    admin: async () => (await requirePlatformAdmin()).ok,
    health: getOpsHealth,
  });
}
