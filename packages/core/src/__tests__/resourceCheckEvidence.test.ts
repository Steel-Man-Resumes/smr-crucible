import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { buildHumanRead, resourceCheckMethod } from '../resourceCheckEvidence';
import { RESOURCE_BAND_FIELDS } from '../resourceDirectoryShared';

const saved = Buffer.from('<article>Office</article>\r\n');
const digest = createHash('sha256').update(saved).digest('hex');
const data = {
  verify_method: 'human_read', observer_id: randomUUID(), evidence_sha256: digest.toUpperCase(),
  source_type: 'official_site', source_url: 'https://example.org/office', observed_on: '2026-01-01',
};

test('an exact saved file yields an unsigned named-review check', () => {
  assert.deepEqual(buildHumanRead(data, saved), {
    ...data, evidence_sha256: digest, review_tier: 'T1', human_approved_by: null, human_approved_on: null,
  });
  assert.doesNotMatch(RESOURCE_BAND_FIELDS, /observer_id|evidence_sha256|human_approved|review_by|quote/);
  for (const method of ['playwright','fetch','org_reply','dataset','human_read']) {
    assert.equal(resourceCheckMethod.parse(method), method);
  }
  assert.throws(() => resourceCheckMethod.parse('browser'));
});

test('the saved page builder fails closed on absent, malformed or mismatched evidence', () => {
  for (const changes of [
    { observer_id: null }, { observer_id: '' }, { observer_id: 'reader' },
    { evidence_sha256: undefined }, { evidence_sha256: 'g'.repeat(64) },
    { evidence_sha256: digest+'\n' }, { evidence_sha256: '0'.repeat(64) },
    { observed_on: '2026-02-30' }, { source_url: 'file:///office' }, { source_type: 'federal_dataset' },
    { verify_method: 'fetch' }, { verify_method: 'playwright' }, { review_tier: 'T4' },
    { human_approved_by: randomUUID() }, { human_approved_on: '2026-01-02' },
  ]) assert.throws(() => buildHumanRead({ ...data, ...changes }, saved));
  assert.throws(() => buildHumanRead(data, saved.subarray(0, -1)));
  assert.throws(() => buildHumanRead({...data, evidence_sha256:createHash('sha256').digest('hex')}, Buffer.alloc(0)));
});
