import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

/**
 * EVERY DATABASE READ MUST REACH THE DATABASE.
 *
 * The Neon HTTP driver is `fetch` underneath, and Next.js patches `fetch` to
 * cache responses -- POSTs with an identical body included -- in a data cache
 * that on Vercel SURVIVES DEPLOYS. So an identical SQL statement with identical
 * parameters, in a route Next did not consider dynamic, was answered from that
 * cache rather than from Postgres.
 *
 * Found 2026-09-20: /api/health/rls reported a table's row-level security as
 * OFF minutes after it was turned on, returned the database's `now()` frozen
 * to the microsecond across calls, and kept doing so across a new deployment.
 * `export const dynamic = "force-dynamic"` on the route did not prevent it.
 * Routes that call auth() were opted out as a side effect of reading cookies;
 * a route that does not was free to serve a stale answer indefinitely. For a
 * security check, a stale "fine" is the worst possible failure.
 */
const NEON_OPTIONS = { fetchOptions: { cache: "no-store" as const } };

/** Only SQLSTATE-shaped codes may reach operational logs. Never include driver details. */
export function databaseErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "unknown";
}

function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return neon(url, NEON_OPTIONS);
}

function getClient() {
  return connect();
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  const client = getClient();
  const rows = await client(sql, params);
  return rows as T[];
}

export async function getOne<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

export async function insert<T = Record<string, unknown>>(
  table: string,
  data: Record<string, unknown>
): Promise<T> {
  const keys = Object.keys(data);
  const values = Object.values(data);
  const placeholders = keys.map((_, i) => `$${i + 1}`);
  const cols = keys.map((k) => `"${k}"`).join(", ");

  const sql = `INSERT INTO "${table}" (${cols}) VALUES (${placeholders.join(", ")}) RETURNING *`;
  const rows = await query<T>(sql, values);
  return rows[0];
}

/* ------------------------------------------------------- scoped access -- */

/**
 * The org this request is acting for. Only an authorization resolver mints one.
 *
 * It is a type rather than a bare string so a raw org id cannot be passed by
 * accident: to get one of these, something has to have established membership.
 */
export interface OrgScope {
  readonly orgId: string;
  readonly userId: string;
  readonly role: "owner" | "org_admin" | "staff";
}

/**
 * Run statements with the organization scope set on the connection, so the
 * DATABASE can enforce the boundary rather than trusting each query to
 * remember a WHERE clause.
 *
 * HOW IT WORKS. The Neon HTTP driver submits a statement array as one
 * transaction, so `set_config(..., true)` -- transaction-local -- is visible to
 * every statement after it and gone the moment the request ends. Row-level
 * security policies read those settings.
 *
 * THE CONSTRAINT THAT SHAPES EVERY CALL SITE: `build` must be SYNCHRONOUS. The
 * whole list ships in a single HTTP request, so there is nothing to await
 * against midway. Build the statements, return them, read the results.
 *
 * WHY THE SCOPE IS NEVER TAKEN FROM A REQUEST. The GUCs are set server-side
 * from an OrgScope that only the authorization resolver can produce. A caller
 * cannot nominate which organization they are acting as; membership decides.
 */
/**
 * Membership resolution, which cannot be org-scoped because it is what
 * DISCOVERS the org. Sets only the user id, which the policy honours for
 * reading your own row and never for writing one.
 */
export async function runAsUser<T = unknown[]>(
  userId: string,
  build: (sql: NeonQueryFunction<false, false>) => unknown[],
  // Optional, additive: a caller whose correctness rests on an isolation level
  // names it instead of trusting the server default (D11 record check).
  opts?: { isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" }
): Promise<T> {
  const client = connect();
  const setup = [client`SELECT set_config('app.user_id', ${userId}, true)`];
  const queries = [...setup, ...build(client)] as never;
  const results = opts?.isolationLevel
    ? await client.transaction(queries, { isolationLevel: opts.isolationLevel })
    : await client.transaction(queries);
  return (results as unknown[]).slice(setup.length) as T;
}

/**
 * query(), run as a specific user so row-level policies that permit somebody
 * to read THEIR OWN rows will pass.
 *
 * A drop-in for `query()` with the user id in front, deliberately: the friction
 * of converting a call site is what leaves it unconverted, and an unconverted
 * read against a protected table now returns an empty result rather than an
 * error. Silent emptiness is the failure mode to design against.
 */
export async function queryAsUser<T = Record<string, unknown>>(
  userId: string,
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  const out = await runAsUser<unknown[][]>(userId, (c) => [
    (c as unknown as (s: string, p?: unknown[]) => unknown)(sql, params),
  ]);
  return (out[0] ?? []) as T[];
}

/** getOne(), as a specific user. */
export async function getOneAsUser<T = Record<string, unknown>>(
  userId: string,
  sql: string,
  params?: unknown[]
): Promise<T | null> {
  const rows = await queryAsUser<T>(userId, sql, params);
  return rows[0] ?? null;
}

export async function runScoped<T = unknown[]>(
  scope: OrgScope,
  build: (sql: NeonQueryFunction<false, false>) => unknown[]
): Promise<T> {
  const client = connect();

  const setup = [
    client`SELECT set_config('app.org_id', ${scope.orgId}, true)`,
    client`SELECT set_config('app.user_id', ${scope.userId}, true)`,
    client`SELECT set_config('app.org_role', ${scope.role}, true)`,
  ];
  const statements = build(client);
  const results = await client.transaction([...setup, ...statements] as never);
  // Drop the three setup row-sets; hand back only what the caller asked for.
  return (results as unknown[]).slice(setup.length) as T;
}

/**
 * The same statement, run once per organization, each time scoped to THAT
 * organization -- in a single transaction, so it is one round trip however
 * many orgs there are.
 *
 * FOR WHOM. Two callers legitimately span organizations: an owner who holds
 * several access codes, and a platform admin's cross-org reports. Neither gets
 * a policy that says "sees everything". They get each org's rows by being
 * scoped to each org in turn, which is the same thing the console already does
 * when a platform admin opens one org. The CALLER must have established that
 * the actor may act for every id in `orgIds`; this function does not check,
 * exactly as runScoped does not.
 *
 * `set_config(..., true)` is honoured per statement inside the transaction:
 * tested as smr_app (2026-09-19, /api/dev/personas) -- zero foreign rows.
 */
export async function runPerOrg<T = Record<string, unknown>>(
  orgIds: string[],
  actorUserId: string,
  sqlText: string,
  paramsFor: (orgId: string) => unknown[]
): Promise<Map<string, T[]>> {
  const out = new Map<string, T[]>();
  if (orgIds.length === 0) return out;
  const client = connect();
  const run = client as unknown as (s: string, p?: unknown[]) => unknown;

  const statements: unknown[] = [
    client`SELECT set_config('app.user_id', ${actorUserId}, true)`,
    client`SELECT set_config('app.org_role', ${"org_admin"}, true)`,
  ];
  for (const orgId of orgIds) {
    statements.push(client`SELECT set_config('app.org_id', ${orgId}, true)`);
    statements.push(run(sqlText, paramsFor(orgId)));
  }
  const results = (await client.transaction(statements as never)) as unknown[];
  // Layout: 2 setup rows, then (set_config, result) pairs.
  orgIds.forEach((orgId, i) => out.set(orgId, (results[2 + i * 2 + 1] ?? []) as T[]));
  return out;
}

/**
 * insert(), as a specific user: for tables a person OWNS, whose row-level
 * policy admits only rows where user_id is that person. The owner column is
 * named, not assumed, because not every owned table calls it `user_id`.
 */
export async function insertAsUser<T = Record<string, unknown>>(
  userId: string,
  table: string,
  data: Record<string, unknown>
): Promise<T> {
  const keys = Object.keys(data);
  const cols = keys.map((k) => `"${k}"`).join(", ");
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await queryAsUser<T>(userId, `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) RETURNING *`, Object.values(data));
  return rows[0];
}
