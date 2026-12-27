-- A saved page has an observer, a separate reviewer and a separate approval.
-- The existing resource_check_guard compares every evidence column on UPDATE.
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM public._migrations WHERE filename = '089_resource_public_bands.sql')
     OR NOT EXISTS (
       SELECT FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
       WHERE p.oid = to_regprocedure('public.resource_band_rows()')
         AND p.prosecdef AND r.rolname = current_user AND (r.rolbypassrls OR r.rolsuper)
     ) OR NOT EXISTS (
       SELECT FROM pg_trigger WHERE tgrelid = 'public.resource_check'::regclass
         AND tgfoid = 'public.resource_check_guard()'::regprocedure AND tgenabled IN ('O','A')
     ) THEN
    RAISE EXCEPTION 'Directory owner and active check guard required';
  END IF;
END $guard$;

ALTER TABLE public.resource_check
  ADD COLUMN observer_id uuid REFERENCES public.platform_admin(user_id),
  ADD COLUMN evidence_sha256 text,
  DROP CONSTRAINT resource_check_verify_method_check,
  ADD CONSTRAINT resource_check_verify_method_check
    CHECK (verify_method IN ('playwright','fetch','dataset','org_reply','human_read')),
  ADD CONSTRAINT resource_check_saved_page CHECK (
    CASE WHEN verify_method = 'human_read' THEN
      observer_id IS NOT NULL AND evidence_sha256 IS NOT NULL
      AND evidence_sha256 COLLATE "C" ~ '^[0-9a-fA-F]{64}$'
      AND source_type IN ('official_site','government_site')
      AND review_tier IS NOT DISTINCT FROM 'T1'
      AND (human_approved_by IS NULL OR
           (review_result = 'PASS' AND confidence IN ('medium','high')
            AND human_approved_on >= observed_on AND human_approved_on < expires_on))
    ELSE observer_id IS NULL AND evidence_sha256 IS NULL END
  );

-- A named approval is a later decision. Never inherit one during an insert.
CREATE FUNCTION public.resource_read_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status <> 'live'
     OR NEW.human_approved_on IS DISTINCT FROM (now() AT TIME ZONE 'UTC')::date THEN
    RAISE EXCEPTION 'A saved page requires separate approval on a live check' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.resource_read_approval_guard() FROM PUBLIC;
CREATE TRIGGER resource_read_approval_guard
  BEFORE INSERT OR UPDATE OF human_approved_by, human_approved_on ON public.resource_check
  FOR EACH ROW WHEN (NEW.verify_method = 'human_read' AND NEW.human_approved_by IS NOT NULL)
  EXECUTE FUNCTION public.resource_read_approval_guard();

-- Preserve the service contract and its owner. Keep the 089 cutoff on a base
-- without 114 and the dated-lead rule on the ordered deployment with 114.
CREATE OR REPLACE FUNCTION public.resource_band_rows()
RETURNS TABLE(service_id uuid, org_name text, service_name text, description text, eligibility text,
 area_id text, area_label text, geo_scope text, state text, county text, counties text[], city text,
 address text, zip text, phone text, hours text, website text, source_url text, last_checked date,
 fees text, what_to_bring text, limits text, expires_on date, verification_tier text,
 tier_confidence text, corroboration_points integer, version text, band text, band_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
BEGIN ATOMIC
 WITH today AS (SELECT (now() AT TIME ZONE 'UTC')::date AS d),
 a AS (
  SELECT p.*, 'A'::text AS band,
         CASE WHEN EXISTS (SELECT FROM public.resource_check rc WHERE rc.service_id=p.service_id
                           AND rc.status='live' AND rc.verify_method='human_read')
              THEN 'A person read the source page. The listing passed review and received approval.'
              ELSE 'We checked the page and it passed review.' END AS band_reason
  FROM public.resource_publication_rows() p
 ),
 cand AS (
  SELECT s.id AS service_id, o.name AS org_name, s.service_name, s.description, s.eligibility, s.area_id, ar.label AS area_label,
         s.geo_scope, s.state, s.county, s.counties, s.city, s.address, s.zip, s.phone, s.hours,
         CASE WHEN o.website IS NOT NULL AND public.resource_host(c.source_url) = public.resource_host(o.website) THEN o.website END AS website,
         c.source_url, c.observed_on AS last_checked, s.fees, s.what_to_bring, s.limits, c.expires_on,
         c.confidence, c.verify_method, c.review_result, c.review_tier, c.human_approved_by, t.d AS today
  FROM public.resource_service s
  JOIN public.resource_org o ON o.id = s.org_id AND o.status = 'active'
  JOIN public.resource_area ar ON ar.area_id = s.area_id
  JOIN LATERAL (
    SELECT k.* FROM public.resource_check k
    WHERE k.service_id = s.id AND k.status = 'live'
    ORDER BY k.observed_on DESC, k.created_at DESC LIMIT 1
  ) c ON true
  CROSS JOIN today t
  WHERE s.status IN ('active','paused') AND s.adult_facing
    AND NOT EXISTS (SELECT 1 FROM a WHERE a.service_id = s.id)
    AND c.review_result IS DISTINCT FROM 'FAIL'
    AND c.fields_hash = public.resource_fields_hash(s, o.name, o.website)
    AND (c.expires_on > t.d - 90 OR EXISTS (
      SELECT FROM public._migrations WHERE filename='114_keep_dated_resources.sql'
    ))
 ),
 bc AS (
  SELECT cd.service_id, cd.org_name, cd.service_name, cd.description, cd.eligibility, cd.area_id, cd.area_label,
         cd.geo_scope, cd.state, cd.county, cd.counties, cd.city, cd.address, cd.zip, cd.phone, cd.hours, cd.website,
         cd.source_url, cd.last_checked, cd.fees, cd.what_to_bring, cd.limits, cd.expires_on,
         coalesce(tv.tier, 'R0') AS verification_tier, NULL::text AS tier_confidence, 0 AS corroboration_points,
         CASE WHEN cd.verify_method = 'dataset' OR cd.confidence = 'low' OR cd.expires_on <= cd.today THEN 'C' ELSE 'B' END AS band,
         CASE WHEN cd.verify_method = 'dataset' THEN 'Found in a government dataset. We have not checked the page.'
              WHEN cd.confidence = 'low' THEN 'Our check of the page was low confidence.'
              WHEN cd.expires_on <= cd.today THEN 'Our last check has lapsed and is due again.'
              WHEN cd.verify_method = 'human_read' AND cd.review_result = 'PASS' AND cd.human_approved_by IS NULL
                THEN 'A person read the source page. The listing is waiting for approval.'
              WHEN cd.verify_method = 'human_read' AND cd.review_result = 'PASS'
                THEN 'A person read the source page. Call to confirm availability.'
              WHEN cd.review_tier = 'T1' AND cd.review_result = 'PASS' AND cd.human_approved_by IS NULL THEN 'Legal, ID or government content waiting for a named approval.'
              WHEN cd.review_result = 'PARTIAL' THEN 'The page supported part of this listing.'
              ELSE 'Listed from the page. No fact check yet.' END AS band_reason
  FROM cand cd
  LEFT JOIN public.resource_service_tier_v tv ON tv.service_id = cd.service_id
 )
 SELECT a.service_id, a.org_name, a.service_name, a.description, a.eligibility, a.area_id, a.area_label, a.geo_scope, a.state, a.county,
        a.counties, a.city, a.address, a.zip, a.phone, a.hours, a.website, a.source_url, a.last_checked, a.fees, a.what_to_bring, a.limits,
        a.expires_on, a.verification_tier, a.tier_confidence, a.corroboration_points, a.version, a.band, a.band_reason
 FROM a
 UNION ALL
 SELECT bc.service_id, bc.org_name, bc.service_name, bc.description, bc.eligibility, bc.area_id, bc.area_label, bc.geo_scope, bc.state, bc.county,
        bc.counties, bc.city, bc.address, bc.zip, bc.phone, bc.hours, bc.website, bc.source_url, bc.last_checked, bc.fees, bc.what_to_bring, bc.limits,
        bc.expires_on, bc.verification_tier, bc.tier_confidence, bc.corroboration_points,
        md5(row(bc.service_id, bc.org_name, bc.service_name, bc.description, bc.eligibility, bc.area_id, bc.geo_scope, bc.state, bc.county, bc.counties,
                bc.city, bc.address, bc.zip, bc.phone, bc.hours, bc.website, bc.source_url, bc.last_checked, bc.fees, bc.what_to_bring, bc.limits,
                bc.expires_on, bc.verification_tier, bc.band)::text),
        bc.band, bc.band_reason
 FROM bc;
END;

INSERT INTO public._migrations(filename) VALUES ('118_resource_human_read.sql');
