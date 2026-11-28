/** Shared response contract for anonymous monitors and authenticated operators. */
export async function opsHealthResponse(request: Request, deps: {
  allowed: () => Promise<boolean>;
  admin: () => Promise<boolean>;
  health: () => Promise<{ ok: boolean }>;
  secret?: string;
}) {
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number) => Response.json({ ok: false }, { status, headers });
  try {
    if (!await deps.allowed()) return fail(429);
    const bearer = request.headers.get("authorization");
    if (bearer !== null && (!deps.secret || bearer !== `Bearer ${deps.secret}`)) return fail(401);
    const detail = bearer !== null || (request.headers.has("cookie") && await deps.admin());
    if (detail && !deps.secret) return fail(401);
    const health = await deps.health();
    return Response.json(detail ? health : { ok: health.ok }, { headers, status: health.ok ? 200 : 503 });
  } catch {
    return fail(503);
  }
}
