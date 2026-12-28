import { createHash } from 'node:crypto';
import { z } from 'zod';

export const resourceCheckMethod = z.enum(['playwright', 'fetch', 'dataset', 'org_reply', 'human_read']);

// Only a page saved by an identified reader can be submitted here.
// No default method, approval, review result or invented publication date.
const read = z.object({
  verify_method: z.literal('human_read'),
  source_type: z.enum(['official_site', 'government_site']),
  source_url: z.url({ protocol: /^https?$/ }),
  observed_on: z.iso.date(),
  observer_id: z.uuid(),
  evidence_sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).length(64),
}).strict();

export function buildHumanRead(input: unknown, saved: Uint8Array) {
  const fields = read.parse(input);
  const digest = createHash('sha256').update(saved).digest('hex');
  if (!saved.byteLength || digest !== fields.evidence_sha256.toLowerCase()) {
    throw new Error('Saved page does not match the recorded evidence');
  }
  return {
    ...fields, evidence_sha256: digest, review_tier: 'T1' as const,
    human_approved_by: null, human_approved_on: null,
  };
}
