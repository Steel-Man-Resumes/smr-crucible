import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(new URL(`../../migrations/${f}`, import.meta.url), "utf8");
const code = (sql: string) => sql.replace(/^\s*--.*$/gm, "");
const migration = code(read("114_keep_dated_resources.sql"));
const bands = code(read("118_resource_human_read.sql"));

test("114 only checks its preconditions and records itself", () => {
  assert.doesNotMatch(migration, /\b(?:CREATE|DELETE|UPDATE|GRANT|REVOKE|DROP|ALTER|TRUNCATE)\b/i);
  assert.deepEqual(migration.match(/INSERT INTO [^\n]+/g),
    ["INSERT INTO public._migrations(filename) VALUES ('114_keep_dated_resources.sql');"]);
});

test("the live function lifts the 90-day cutoff only when 114 is recorded", () => {
  assert.match(bands, /AND \(c\.expires_on > t\.d - 90 OR EXISTS \(\s*SELECT FROM public\._migrations WHERE filename='114_keep_dated_resources\.sql'\s*\)\)/);
  assert.equal(bands.match(/t\.d - 90/g)?.length, 1);
});
