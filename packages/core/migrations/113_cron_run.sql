-- Apply with the repository runner (migrate.ts). Avoid the SQL editor.
-- For a hand-run, BEGIN before this file and record the ledger entry before COMMIT:
-- INSERT INTO _migrations(filename) VALUES ('113_cron_run.sql') ON CONFLICT (filename) DO NOTHING;
-- Operational heartbeats only. The note vocabulary cannot contain user data.
CREATE TABLE IF NOT EXISTS cron_run (
  id bigserial PRIMARY KEY,
  job text NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT now(),
  ok boolean NOT NULL,
  note text CHECK (note IS NULL OR note = 'job_error')
);
CREATE INDEX IF NOT EXISTS cron_run_job_time ON cron_run (job, ran_at DESC);
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'smr_app') THEN
    GRANT SELECT, INSERT, DELETE ON cron_run TO smr_app;
    GRANT USAGE ON SEQUENCE cron_run_id_seq TO smr_app;
  END IF;
END $$;
