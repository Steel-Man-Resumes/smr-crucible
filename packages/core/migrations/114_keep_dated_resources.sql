-- Keep dated leads visible in C. Replace just the service function from 089.
-- Its signature, owner, grants and the security-barrier view remain in place.
-- A lapsed check never qualifies a service for A or B. Withdrawal and FAIL
-- still take effect. No service, check, chain or employer row is edited.
-- Rollback: restore the 089 service function with CREATE OR REPLACE via a
-- separate reviewed migration. Do not drop the view or run all of 089 again.
SET LOCAL lock_timeout = '5s';
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM public._migrations WHERE filename='089_resource_public_bands.sql')
     OR to_regclass('public.resource_band_publication_v') IS NULL
     OR NOT EXISTS (
       SELECT FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
       WHERE p.oid=to_regprocedure('public.resource_band_rows()')
         AND p.prosecdef AND r.rolname=current_user AND (r.rolbypassrls OR r.rolsuper)
     ) THEN
    RAISE EXCEPTION 'Apply as the directory owner after migration 089';
  END IF;
END $guard$;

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
  SELECT p.*, 'A'::text AS band, 'We checked the page and it passed review.'::text AS band_reason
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

INSERT INTO public._migrations(filename) VALUES ('114_keep_dated_resources.sql');
