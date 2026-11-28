-- Apply with the repository runner (migrate.ts). Avoid the SQL editor.
-- For a hand-run, BEGIN before this file and record the ledger entry before COMMIT:
-- INSERT INTO _migrations(filename) VALUES ('114_account_retention.sql') ON CONFLICT (filename) DO NOTHING;
-- Inactive-account retention. No warnings, mail or deletion during migration.
-- Keep only the latest timestamp so a purged counter or removed artifact cannot
-- make a returning person look inactive again. NULL means no observed activity.
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Retention inventory needs the migration owner to see all activity and memberships';
  END IF;
END $$;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS retention_last_activity_at timestamptz,
  ADD COLUMN IF NOT EXISTS retention_warned_at timestamptz,
  ADD COLUMN IF NOT EXISTS retention_warning_claim uuid,
  ADD COLUMN IF NOT EXISTS retention_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS retention_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retention_sandbox boolean NOT NULL DEFAULT false;

-- An owner records an organization's explicit request here. Missing rows
-- protect the organization, including ones created after this migration.
CREATE TABLE IF NOT EXISTS retention_org_request (
  access_code_id uuid PRIMARY KEY REFERENCES access_code(id) ON DELETE CASCADE
);
REVOKE ALL ON retention_org_request FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'smr_app') THEN
    REVOKE ALL ON retention_org_request FROM smr_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.smr_retention_observe() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE account uuid; seen timestamptz;
BEGIN
  -- Trigger arguments are identifiers / expressions constructed below by the
  -- migration owner. Only the owner id and timestamps leave the source row.
  EXECUTE format('SELECT ($1).%I, %s', TG_ARGV[0], TG_ARGV[1]) INTO account, seen USING NEW;
  UPDATE public.users SET retention_last_activity_at = greatest(retention_last_activity_at, seen),
    retention_warned_at = NULL, retention_warning_claim = NULL, retention_claimed_at = NULL
    WHERE id = account AND seen IS NOT NULL AND (
      retention_last_activity_at IS NULL OR retention_last_activity_at <= seen - interval '24 hours'
      OR seen >= retention_warned_at
      OR (retention_warning_claim IS NOT NULL AND seen >= retention_claimed_at)
    );
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.smr_retention_observe() FROM PUBLIC;

-- This single inventory drives both historical maxima and future observations.
-- It never reads the contents of a document, conversation, support ticket or credential.
DO $$
DECLARE s record; cols text; trigger_cols text;
BEGIN
  FOR s IN SELECT * FROM (VALUES
    ('user_session', 'user_id', 'created_at,last_seen_at,mfa_verified_at,revoked_at'),
    ('user_login_event', 'user_id', 'created_at'),
    ('user_two_factor', 'user_id', 'created_at,confirmed_at,updated_at'),
    ('forge_session', 'user_id', 'started_at,completed_at,last_activity_at'),
    ('refinery_artifact', 'user_id', 'created_at,updated_at,approved_at'),
    ('artifact_revision', 'user_id', 'created_at'),
    ('forge_writer_receipt', 'user_id', 'issued_at'),
    ('consumer_profile', 'user_id', 'created_at,updated_at'),
    ('consumer_consent', 'user_id', 'granted_at,revoked_at'),
    ('consumer_consent_event', 'user_id', 'created_at'),
    ('user_progress_event', 'user_id', 'created_at'),
    ('secure_object', 'owner_user_id', 'created_at'),
    ('vault_document', 'user_id', 'created_at,updated_at'),
    ('avatar_asset', 'user_id', 'created_at'),
    ('record_check_saved', 'user_id', 'created_at'),
    ('job_application', 'user_id', 'created_at,updated_at,status_updated_at,jd_fetched_at'),
    ('application_document', 'user_id', 'created_at'),
    ('application_status_event', 'user_id', 'created_at'),
    ('user_hidden_employer', 'user_id', 'created_at'),
    ('career_lane', 'user_id', 'created_at,updated_at,archived_at'),
    ('lane_focus', 'user_id', 'updated_at'),
    ('lane_tool_intro', 'user_id', 'dismissed_at'),
    ('practice_entry', 'user_id', 'created_at,updated_at'),
    ('decision_log', 'user_id', 'ts'),
    ('ai_usage', 'user_id', 'created_at,updated_at'),
    ('ai_token_usage', 'user_id', 'created_at'),
    ('ai_operation', 'user_id', 'created_at,finished_at'),
    ('partner_usage_event', 'user_id', 'occurred_at'),
    ('coach_conversation', 'user_id', 'created_at'),
    ('disclosure_rehearsal_session', 'owner_user_id', 'started_at,ended_at'),
    ('disclosure_rehearsal_chunk', 'owner_user_id', 'created_at'),
    ('interview_voice_session', 'owner_user_id', 'started_at,ended_at'),
    ('interview_voice_chunk', 'owner_user_id', 'created_at'),
    ('voice_session', 'user_id', 'started_at,ended_at'),
    ('support_request', 'user_id', 'created_at,seen_at'),
    ('resource_feedback', 'user_id', 'created_at'),
    ('tablet_session', 'imported_by', 'imported_at,import_saved_at'),
    ('premium_access_request', 'user_id', 'created_at'),
    ('progression_request', 'user_id', 'created_at'),
    ('tailor_batch_claim', 'user_id', 'claimed_at,finished_at'),
    ('access_code_redemption', 'user_id', 'redeemed_at'),
    ('access_code_departure', 'user_id', 'left_at'),
    ('sharing_ack', 'user_id', 'acknowledged_at'),
    ('sharing_grant', 'user_id', 'granted_at,revoked_at'),
    ('sharing_request', 'user_id', 'answered_at'),
    ('staff_suggestion', 'client_user_id', 'responded_at'),
    ('org_seat_offer', 'user_id', 'decided_at'),
    ('org_staff_invite', 'user_id', 'accepted_at,declined_at'),
    ('org_activity', 'actor_user_id', 'at'),
    ('staff_handoff', 'participant_user_id', 'seen_at'),
    ('saved_view', 'owner_user_id', 'created_at,updated_at'),
    ('view_change_log', 'user_id', 'at,undone_at'),
    ('ai_skill_run', 'actor_user_id', 'at'),
    ('team_comment', 'author_user_id', 'created_at,edited_at'),
    ('staff_draft', 'user_id', 'created_at,updated_at'),
    ('org_change_request', 'requested_by', 'created_at'),
    ('org_change_reply', 'author_user_id', 'created_at'),
    ('directory_contribution', 'submitted_by', 'created_at'),
    ('staff_rewards_setting', 'user_id', 'updated_at'),
    ('staff_kudos', 'from_user_id', 'created_at,withdrawn_at'),
    ('staff_inbox_item', 'recipient_user_id', 'read_at'),
    ('staff_milestone', 'user_id', 'seen_at')
  ) AS sources(tbl, owner_col, timestamps) LOOP
    SELECT string_agg(format('%I', c), ', '), string_agg(format('($1).%I', c), ', ')
      INTO cols, trigger_cols FROM unnest(string_to_array(s.timestamps, ',')) c;
    EXECUTE format('UPDATE public.users u SET retention_last_activity_at = h.latest
      FROM (SELECT %1$I AS uid, max(greatest(%2$s)) AS latest FROM public.%3$I GROUP BY %1$I) h
      WHERE u.id = h.uid AND h.latest IS NOT NULL AND
        (u.retention_last_activity_at IS NULL OR u.retention_last_activity_at < h.latest)', s.owner_col, cols, s.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS smr_retention_activity ON public.%I', s.tbl);
    EXECUTE format('CREATE TRIGGER smr_retention_activity AFTER INSERT OR UPDATE OF %I, %s ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.smr_retention_observe(%L, %L)',
      s.owner_col, cols, s.tbl, s.owner_col, 'greatest(' || trigger_cols || ')');
  END LOOP;
END $$;

-- A self-access log identifies the actual reader as well as the subject.
-- Staff and service reads of a participant's record do not prove a visit.
UPDATE public.users u SET retention_last_activity_at = h.latest
  FROM (SELECT target_user_id, max(accessed_at) AS latest FROM public.data_access_log
    WHERE accessor_type = 'user' AND accessor_id = target_user_id::text GROUP BY target_user_id) h
  WHERE u.id = h.target_user_id AND (u.retention_last_activity_at IS NULL OR u.retention_last_activity_at < h.latest);
DROP TRIGGER IF EXISTS smr_retention_activity ON data_access_log;
CREATE TRIGGER smr_retention_activity AFTER INSERT ON data_access_log FOR EACH ROW
  WHEN (NEW.accessor_type = 'user' AND NEW.accessor_id = NEW.target_user_id::text)
  EXECUTE FUNCTION public.smr_retention_observe('target_user_id','($1).accessed_at');

-- Auth.js has no historical sign-in timestamp on these rows. Observe new
-- links and sessions at write time. An expiry is not a sign-in timestamp.
DROP TRIGGER IF EXISTS smr_retention_activity ON accounts;
CREATE TRIGGER smr_retention_activity AFTER INSERT OR UPDATE ON accounts FOR EACH ROW
  EXECUTE FUNCTION public.smr_retention_observe('userId','statement_timestamp()');
DROP TRIGGER IF EXISTS smr_retention_activity ON sessions;
CREATE TRIGGER smr_retention_activity AFTER INSERT OR UPDATE ON sessions FOR EACH ROW
  EXECUTE FUNCTION public.smr_retention_observe('userId','statement_timestamp()');

UPDATE users SET retention_last_activity_at = greatest(retention_last_activity_at,
  "emailVerified", password_updated_at, next_step_cached_at,
  CASE WHEN email_proof_source IS NOT NULL THEN email_proven_at END)
WHERE retention_last_activity_at IS DISTINCT FROM greatest(retention_last_activity_at,
  "emailVerified", password_updated_at, next_step_cached_at,
  CASE WHEN email_proof_source IS NOT NULL THEN email_proven_at END);

-- Preserve dated proof on newly inserted account rows too. Pre-provisioned
-- rows without a dated signal keep NULL.
CREATE OR REPLACE FUNCTION public.smr_retention_initial_activity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.retention_last_activity_at := greatest(NEW.retention_last_activity_at,
    NEW."emailVerified", NEW.password_updated_at, NEW.next_step_cached_at,
    CASE WHEN NEW.email_proof_source IS NOT NULL THEN NEW.email_proven_at END);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS smr_retention_initial_activity ON users;
CREATE TRIGGER smr_retention_initial_activity BEFORE INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION public.smr_retention_initial_activity();

-- Settings edits may have no timestamp of their own. A change of inbox must
-- always invalidate the warning issued for the old address.
CREATE OR REPLACE FUNCTION public.smr_retention_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.retention_last_activity_at := greatest(now(), NEW.retention_last_activity_at);
  NEW.retention_warned_at := NULL;
  NEW.retention_warning_claim := NULL;
  NEW.retention_claimed_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS smr_retention_settings ON users;
CREATE TRIGGER smr_retention_settings BEFORE UPDATE OF
  email, name, image, "emailVerified", email_proven_at, email_proof_source, next_step_cached_at, password_updated_at, password_hash,
  two_factor_enabled, ui_avatar, ui_density, ui_reduced_motion, ui_font_scale, coach_name, coach_style, coach_voice, coach_plain_language,
  coach_language, coach_length, coach_focus, coach_creativity, onboarding_tour_complete,
  onboarding_tour_deferrals, current_stage, staff_prefs, forge_package_email
  ON users FOR EACH ROW EXECUTE FUNCTION public.smr_retention_settings();

-- A hold or sandbox reclassification invalidates a warning without supplying
-- evidence that the account owner used the service.
CREATE OR REPLACE FUNCTION public.smr_retention_reset_warning() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.retention_warned_at := NULL;
  NEW.retention_warning_claim := NULL;
  NEW.retention_claimed_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS smr_retention_reset_warning ON users;
CREATE TRIGGER smr_retention_reset_warning BEFORE UPDATE OF retention_hold, retention_sandbox ON users
  FOR EACH ROW EXECUTE FUNCTION public.smr_retention_reset_warning();

CREATE INDEX IF NOT EXISTS partner_usage_user ON partner_usage_event(user_id) WHERE user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.smr_retention_action(u public.users, protected_emails text[])
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
SET row_security = off AS $$
  SELECT CASE
    WHEN u.retention_hold OR u.retention_sandbox OR u.tier IN ('admin', 'partner', 'observer')
      OR lower(trim(u.email)) = ANY(protected_emails)
      OR lower(trim(u.email)) ~ '@([^@]+\.)?(example\.(com|org|net)|[^@]*\.(test|example|invalid|localhost)|test|example|invalid|localhost)$'
      OR EXISTS (SELECT FROM platform_admin WHERE user_id = u.id)
      OR EXISTS (SELECT FROM org_staff WHERE user_id = u.id)
      OR EXISTS (SELECT FROM unit_member WHERE user_id = u.id)
      OR EXISTS (SELECT FROM access_code WHERE partner_user_id = u.id)
      OR EXISTS (SELECT FROM (
        SELECT access_code_id FROM access_code_redemption WHERE user_id = u.id
        UNION ALL SELECT access_code_id FROM org_invite WHERE user_id = u.id
        UNION ALL SELECT access_code_id FROM org_staff_invite WHERE user_id = u.id
        UNION ALL SELECT access_code_id FROM access_code_departure WHERE user_id = u.id
        UNION ALL SELECT access_code_id FROM enrollment WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM client_staff_assignment WHERE client_user_id = u.id
        UNION ALL SELECT access_code_id FROM case_note WHERE client_user_id = u.id
        UNION ALL SELECT access_code_id FROM staff_task WHERE client_user_id = u.id
        UNION ALL SELECT access_code_id FROM staff_suggestion WHERE client_user_id = u.id
        UNION ALL SELECT access_code_id FROM outcome_record WHERE client_user_id = u.id
        UNION ALL SELECT access_code_id FROM participant_contact WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM referral WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM custom_field_value WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM team_comment WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM staff_handoff WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM staff_draft WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM ai_skill_run WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM org_activity WHERE participant_user_id = u.id
        UNION ALL SELECT access_code_id FROM sharing_ack WHERE user_id = u.id
        UNION ALL SELECT access_code_id FROM sharing_grant WHERE user_id = u.id
        UNION ALL SELECT access_code_id FROM sharing_request WHERE user_id = u.id
        UNION ALL SELECT a.id FROM partner_usage_event e LEFT JOIN access_code a ON a.code = e.code
          WHERE e.user_id = u.id
        UNION ALL SELECT access_code_id FROM org_seat_offer WHERE user_id = u.id AND status IN ('pending','accepted')
      ) linked WHERE NOT EXISTS (SELECT FROM retention_org_request r WHERE r.access_code_id = linked.access_code_id))
      THEN 'excluded'
    WHEN u.retention_last_activity_at IS NULL THEN 'unknown'
    -- Automatic mail requires a proven inbox (079). A backfilled proof with
    -- no source, or an account without an address, cannot start a warning clock.
    WHEN nullif(trim(u.email), '') IS NULL OR u.email_proof_source IS NULL THEN 'excluded'
    -- Allow for a last observation suppressed within the 24-hour write window.
    WHEN u.retention_last_activity_at + interval '24 hours' > now() - interval '23 months'
      OR EXISTS (SELECT FROM sessions WHERE "userId" = u.id AND expires > now()) THEN 'active'
    WHEN u.retention_warned_at IS NULL OR u.retention_warned_at <= u.retention_last_activity_at THEN 'warn'
    WHEN u.retention_last_activity_at + interval '24 hours' <= now() - interval '24 months'
      AND u.retention_warned_at <= now() - interval '30 days' THEN 'delete'
    ELSE 'waiting' END
$$;

CREATE OR REPLACE FUNCTION public.smr_guard_retention_delete(account uuid, protected_emails text[])
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users;
BEGIN
  SELECT * INTO u FROM public.users WHERE id = account FOR UPDATE;
  IF u.id IS NULL OR public.smr_retention_action(u, protected_emails) IS DISTINCT FROM 'delete' THEN
    RAISE EXCEPTION 'Account no longer eligible' USING ERRCODE = 'P0R01';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.smr_retention_action(public.users,text[]),
  public.smr_guard_retention_delete(uuid,text[]) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'smr_app') THEN
    GRANT EXECUTE ON FUNCTION public.smr_retention_action(public.users,text[]),
      public.smr_guard_retention_delete(uuid,text[]) TO smr_app;
  END IF;
END $$;
