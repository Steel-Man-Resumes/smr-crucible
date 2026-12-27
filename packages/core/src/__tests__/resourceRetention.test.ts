import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const original = readFileSync(new URL("../../migrations/089_resource_public_bands.sql", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../migrations/114_keep_dated_resources.sql", import.meta.url), "utf8");

test("resource retention changes only the 90-day service cutoff from 089", () => {
  const previous = original.slice(original.indexOf("CREATE FUNCTION public.resource_band_rows()"),
    original.indexOf("CREATE VIEW resource_band_publication_v")).trim();
  const cutoff = "    AND c.expires_on > t.d - 90\n";
  assert.ok(previous.includes(cutoff));
  const expected = previous.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION").replace(cutoff, "");
  const statement = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION"), migration.indexOf("INSERT INTO public._migrations"));
  assert.equal(statement.trim(), expected);
  assert.doesNotMatch(migration, /^\s*(?:DELETE|UPDATE|GRANT|REVOKE|DROP|ALTER)\s/im);
});
