import { test } from "node:test";
import assert from "node:assert/strict";
import { readJobSearchFilters } from "@crucible/core/src/jobSearchFilters";
import { fetchJSearchJobs, jsearchUrl } from "../job-providers";
import { JSEARCH_DEFAULT_30_DAY_CAP, jsearchRequestCap } from "../job-search-core";

test("JSearch calls OpenWeb Ninja direct with the key in x-api-key, never RapidAPI", async () => {
  const url = jsearchUrl("welder", "Sample City, CO", readJobSearchFilters({}));
  assert.equal(url.origin, "https://api.openwebninja.com");
  assert.equal(url.pathname, "/jsearch/search-v2");
  process.env.JSEARCH_API_KEY = "synthetic-test-value";
  const original = globalThis.fetch;
  const seen: { url: string; headers: Record<string, string> }[] = [];
  globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), headers: (init?.headers || {}) as Record<string, string> });
    return new Response(JSON.stringify({ data: { jobs: [], cursor: null } }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await fetchJSearchJobs("welder", "Sample City, CO", 10, { filters: readJobSearchFilters({}) });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].headers["x-api-key"], "synthetic-test-value");
    assert.ok(!Object.keys(seen[0].headers).some(h => /rapidapi/i.test(h)), "no RapidAPI headers");
    assert.ok(!seen[0].url.includes("rapidapi"), "no RapidAPI host");
  } finally { globalThis.fetch = original; delete process.env.JSEARCH_API_KEY; }
});

test("JSearch 30-day request cap reads its env and defaults safely", () => {
  const saved = process.env.JSEARCH_MONTHLY_REQUEST_CAP;
  try {
    delete process.env.JSEARCH_MONTHLY_REQUEST_CAP; assert.equal(jsearchRequestCap(), JSEARCH_DEFAULT_30_DAY_CAP);
    process.env.JSEARCH_MONTHLY_REQUEST_CAP = "250"; assert.equal(jsearchRequestCap(), 250);
    process.env.JSEARCH_MONTHLY_REQUEST_CAP = "0"; assert.equal(jsearchRequestCap(), 0, "0 turns JSearch off");
    process.env.JSEARCH_MONTHLY_REQUEST_CAP = "abc"; assert.equal(jsearchRequestCap(), JSEARCH_DEFAULT_30_DAY_CAP);
    process.env.JSEARCH_MONTHLY_REQUEST_CAP = "-5"; assert.equal(jsearchRequestCap(), JSEARCH_DEFAULT_30_DAY_CAP);
  } finally { if (saved === undefined) delete process.env.JSEARCH_MONTHLY_REQUEST_CAP; else process.env.JSEARCH_MONTHLY_REQUEST_CAP = saved; }
});
