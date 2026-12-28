-- Keep an otherwise eligible lapsed listing in band C, with its original check date.
-- 118_resource_human_read.sql already carries the rule: its resource_band_rows() keeps
-- the 90-day cutoff until this file is in the ledger. So this file records itself and
-- replaces nothing. On a new database 114 runs first and 118 then creates the function.
-- No service, check, chain or employer row is edited. A and B are unchanged.
-- Withdrawal, a FAIL and changed listing facts still remove a listing.
-- Rollback: delete this ledger row in a reviewed operation; the cutoff returns.
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM public._migrations WHERE filename = '089_resource_public_bands.sql')
     OR to_regclass('public.resource_band_publication_v') IS NULL THEN
    RAISE EXCEPTION 'Apply after migration 089';
  END IF;
  -- Where 118 has already run, its function must be the live one.
  IF EXISTS (SELECT FROM public._migrations WHERE filename = '118_resource_human_read.sql')
     AND pg_get_functiondef('public.resource_band_rows()'::regprocedure)
         NOT LIKE '%114_keep_dated_resources.sql%' THEN
    RAISE EXCEPTION 'resource_band_rows() does not carry the dated-listing rule';
  END IF;
END $guard$;

INSERT INTO public._migrations(filename) VALUES ('114_keep_dated_resources.sql');
