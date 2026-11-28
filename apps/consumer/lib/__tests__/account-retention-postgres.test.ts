/** Exercise the two migrations and the actual erase transaction on synthetic local Postgres data. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { retentionOperations, runAccountRetention } from "../account-retention";
import { eraseStatements } from "@crucible/core/dist/eraseUserData";

test("retention inventory, exclusions, warning gap, RLS, atomic erase and R2 queue", { timeout: 180_000 }, async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  const dir = new URL("../../../../packages/core/migrations/", import.meta.url);
  const q = (sql: string, params: unknown[] = []) => db.query(sql, params);
  const account = async (email: string) => {
    const { rows } = await db.query<{ id: string }>(
      "INSERT INTO users(email, email_proof_source) VALUES ($1, 'email_link') RETURNING id", [email]);
    return rows[0].id;
  };
  const action = async (id: string, protectedEmails: string[] = []) => {
    const { rows } = await db.query<{ action: string }>(
      "SELECT smr_retention_action(u, $2::text[]) AS action FROM users u WHERE id = $1", [id, protectedEmails]);
    return rows[0]?.action;
  };
  const erase = (id: string, mode: "account" | "retention" | "data", interrupt = false) => db.transaction(async tx => {
    await tx.exec("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE; SET LOCAL ROLE smr_app");
    await tx.query("SELECT set_config('app.user_id', $1, true)", [id]);
    for (const [index, sql] of eraseStatements(mode).entries()) {
      await tx.query(sql, mode === "retention" && index === 0 ? [id, []] : [id]);
      if (interrupt && index === 1) throw new Error("interrupt after enqueue");
    }
  });
  try {
    await db.exec(`CREATE TABLE _migrations(filename text PRIMARY KEY, applied_at timestamptz DEFAULT now());
      CREATE ROLE smr_app NOSUPERUSER NOBYPASSRLS; GRANT USAGE ON SCHEMA public TO smr_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO smr_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO smr_app;`);
    const apply = async (file: string) => {
      const sql = readFileSync(new URL(file, dir), "utf8");
      await db.exec(`BEGIN; ${sql}\n; INSERT INTO _migrations(filename) VALUES ('${file}') ON CONFLICT DO NOTHING; COMMIT;`);
    };
    for (const file of readdirSync(dir).filter(f => /^\d{3}_.+\.sql$/.test(f) && f.slice(0, 3) < "114").sort()) {
      await apply(file);
    }
    const id = await account("fixture@retention.unit");
    const other = await account("other@retention.unit");
    await q("INSERT INTO user_session(jti,user_id,created_at,last_seen_at) VALUES ('fixture',$1,now()-interval '4 years',now()-interval '3 years')", [id]);
    await q(`INSERT INTO refinery_artifact(user_id, artifact_type, content, created_at, updated_at)
      VALUES ($1, 'resume', '{}', now() - interval '26 months', now() - interval '25 months')`, [id]);
    await apply("114_account_retention.sql");
    assert.equal(await action(other), "unknown");
    await q("UPDATE users SET retention_hold = true WHERE id = $1", [other]);
    await q("UPDATE users SET retention_hold = false WHERE id = $1", [other]);
    assert.equal(await action(other), "unknown", "lifting a hold cannot invent activity");
    assert.equal(await action(id), "warn");
    assert.deepEqual((await q(`SELECT u.retention_last_activity_at = a.updated_at AS latest
      FROM users u JOIN refinery_artifact a ON a.user_id = u.id WHERE u.id = $1`, [id])).rows, [{ latest: true }]);

    // Run the real warning SQL. The fake provider can fail, accept a
    // duplicate retry, or let a session ping land before its response.
    const rows = async <T>(sql: string, params?: unknown[]) => (await db.query(sql, params)).rows as T[];
    const keys: string[] = [];
    let outcome: "failed" | "accepted" | "activity" = "failed";
    const copy = { subject: "fixture", html: "fixture", text: "fixture" };
    const ops = retentionOperations(rows, async (_, __, key) => {
      keys.push(key!);
      if (outcome === "failed") throw Error("fixture failure");
      if (outcome === "activity") await q("UPDATE user_session SET last_seen_at = now() WHERE user_id = $1", [id]);
      return "fixture receipt";
    }, async (userId, mode) => {
      assert.equal(mode, "retention");
      await erase(userId, "retention");
    });
    const snapshot = () => q("SELECT retention_warned_at, retention_warning_claim, retention_claimed_at FROM users ORDER BY id");
    const prior = (await snapshot()).rows;
    assert.deepEqual(await runAccountRetention("dry_run", ops), { mode: "dry_run", wouldWarn: 1, wouldDelete: 0, excluded: 0, unknown: 1 });
    assert.deepEqual((await snapshot()).rows, prior);
    assert.equal(keys.length, 0);
    await assert.rejects(ops.warn(id, [], copy), /fixture failure/);
    assert.deepEqual((await q("SELECT retention_warned_at FROM users WHERE id = $1", [id])).rows, [{ retention_warned_at: null }]);
    assert.equal(await ops.warn(id, [], copy), false, "overlap cannot send another warning");
    await q("UPDATE users SET retention_claimed_at = now() - interval '11 minutes' WHERE id = $1", [id]);
    outcome = "accepted";
    assert.equal(await ops.warn(id, [], copy), true);
    assert.equal(keys[0], keys[1], "provider idempotency survives a retry");
    assert.equal(await action(id), "waiting");
    await q("UPDATE users SET retention_warned_at = NULL WHERE id = $1", [id]);
    outcome = "activity";
    assert.equal(await ops.warn(id, [], copy), false, "a late receipt cannot start the clock after activity");
    assert.equal(await action(id), "active");
    await q("UPDATE users SET retention_last_activity_at = now() - interval '25 months' WHERE id = $1", [id]);
    const markWarned = (days: number) => q("UPDATE users SET retention_warned_at = now() - make_interval(days => $2) WHERE id = $1", [id, days]);
    await markWarned(29);
    assert.equal(await action(id), "waiting");
    await markWarned(30);
    assert.equal(await action(id), "delete");
    assert.equal(await action(id, ["fixture@retention.unit"]), "excluded");
    await q("UPDATE users SET retention_last_activity_at = now() - interval '23 months' WHERE id = $1", [id]);
    assert.equal(await action(id), "waiting");
    await q("UPDATE users SET retention_last_activity_at = now() - interval '24 months' WHERE id = $1", [id]);
    assert.equal(await action(id), "delete");
    await q("UPDATE users SET retention_hold = true WHERE id = $1", [id]);
    assert.equal(await action(id), "excluded");
    await q("UPDATE users SET retention_hold = false, retention_sandbox = true WHERE id = $1", [id]);
    assert.equal(await action(id), "excluded");
    assert.equal(await action(await account("persona@example.org")), "excluded");

    const { rows: [org] } = await db.query<{ id: string }>(
      "INSERT INTO access_code(code, partner_name, tier, partner_user_id) VALUES ('fixture', 'Sample', 'client', $1) RETURNING id", [other]);
    assert.equal(await action(other), "excluded", "org owner");
    await q("UPDATE access_code SET partner_user_id = NULL WHERE id = $1", [org.id]);
    await q("INSERT INTO org_staff(access_code_id, user_id, role) VALUES ($1, $2, 'staff')", [org.id, other]);
    assert.equal(await action(other), "excluded", "staff");
    await q("UPDATE org_staff SET role = 'org_admin' WHERE user_id = $1", [other]);
    assert.equal(await action(other), "excluded", "org admin");
    await q("DELETE FROM org_staff WHERE user_id = $1", [other]);
    await q("INSERT INTO platform_admin(user_id) VALUES ($1)", [other]);
    assert.equal(await action(other), "excluded", "platform admin");
    await q("DELETE FROM platform_admin WHERE user_id = $1", [other]);
    await q("INSERT INTO access_code_redemption(access_code_id,user_id) VALUES ($1,$2)", [org.id, other]);
    await db.exec("SET ROLE smr_app");
    assert.equal(await action(other), "excluded", "protected membership is visible to the decision function");
    await assert.rejects(q("INSERT INTO retention_org_request VALUES ($1)", [org.id]), /permission denied/);
    await db.exec("RESET ROLE");
    await q("INSERT INTO retention_org_request VALUES ($1)", [org.id]);
    assert.notEqual(await action(other), "excluded", "a recorded request applies to this organization");

    const { rows: [second] } = await db.query<{ id: string }>(
      "INSERT INTO access_code(code,partner_name,tier) VALUES ('fixture2','Sample','client') RETURNING id");
    await q("INSERT INTO access_code_redemption(access_code_id,user_id) VALUES ($1,$2)", [second.id, other]);
    assert.equal(await action(other), "excluded", "every linked org must have requested deletion");
    await q("UPDATE users SET retention_sandbox = false WHERE id = $1", [id]);
    await q("UPDATE users SET email_proof_source = NULL WHERE id = $1", [id]);
    assert.equal(await action(id), "excluded", "an unproven inbox cannot start a warning clock");
    await q("UPDATE users SET email_proof_source = 'email_link' WHERE id = $1", [id]);
    await q(`INSERT INTO secure_object(owner_user_id,object_key,bucket,purpose,mime_type,byte_size,iv,auth_tag,key_version,aad)
      VALUES ($1,'fixture-key','fixture-bucket','document','text/plain',1,'fixture','fixture','fixture','fixture')`, [id]);
    await q("UPDATE users SET retention_last_activity_at = now() - interval '25 months' WHERE id = $1", [id]);
    await markWarned(31);
    await db.exec("SET ROLE smr_app");
    await q("UPDATE user_session SET last_seen_at = now() WHERE user_id = $1", [id]);
    await db.exec("RESET ROLE");
    assert.equal(await action(id), "active");
    assert.deepEqual((await q("SELECT retention_warned_at FROM users WHERE id = $1", [id])).rows, [{ retention_warned_at: null }]);
    await assert.rejects(erase(id, "retention"), /no longer eligible/);
    await q("UPDATE users SET retention_last_activity_at = now() - interval '25 months' WHERE id = $1", [id]);
    assert.equal(await action(id), "warn", "returning starts a new warning cycle");
    await markWarned(31);
    await assert.rejects(erase(id, "retention", true), /interrupt after enqueue/);
    assert.equal((await q("SELECT 1 FROM secure_object WHERE owner_user_id = $1", [id])).rows.length, 1);
    assert.equal((await q("SELECT 1 FROM deletion_task WHERE user_id = $1", [id])).rows.length, 0);
    assert.deepEqual(await runAccountRetention("live", ops, copy), { mode: "live", warned: 0, deleted: 1 });
    assert.equal(await action(id), undefined);
    assert.deepEqual((await q("SELECT status,target_ref FROM deletion_task WHERE user_id = $1", [id])).rows,
      [{ status: "pending", target_ref: "fixture-bucket::fixture-key" }]);
    await erase(other, "data");
    assert.equal((await q("SELECT 1 FROM users WHERE id = $1", [other])).rows.length, 1);
    await erase(other, "account");
    assert.equal(await action(other), undefined);
  } finally {
    await db.close();
  }
});
