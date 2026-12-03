-- ===================================================================
-- Email from Signify ID (2026-12-01)
--
-- Signify ID is the one place in the fleet that sends email, through Resend
-- (src/mailer.js). Other apps ask ID to send for them, so there is one key,
-- one log and one switch.
--
-- platform_settings: settings that belong to the whole deployment rather than
-- to one school. A super admin changes them on the console, so turning email
-- off does not need a redeploy. 'email' is the first key.
--
-- email_log: every email ID sent, or decided not to send, and why. It keeps
-- the recipient's address and the subject line. The message itself is held
-- in `payload` only while a failed email waits to be tried again, and is
-- cleared the moment it is sent or given up on (at most about 9 hours).
-- Rows are deleted after 90 days (maintenance.js), and with the account.
-- ===================================================================

CREATE TABLE platform_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE email_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL,
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  to_email    text NOT NULL,
  subject     text NOT NULL,
  tenant_id   uuid REFERENCES tenants(id) ON DELETE SET NULL,
  app_id      uuid REFERENCES apps(id) ON DELETE SET NULL,
  status      text NOT NULL CHECK (status IN ('sending', 'retrying', 'sent', 'failed', 'skipped')),
  reason      text,
  provider_id text,
  attempts    integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  payload     jsonb,
  alerted_at  timestamptz,
  CHECK (payload IS NULL OR status IN ('sending', 'retrying'))
);

CREATE INDEX email_log_created_idx ON email_log (created_at DESC);
CREATE INDEX email_log_user_idx ON email_log (user_id);
CREATE INDEX email_log_retry_idx ON email_log (next_attempt_at) WHERE status = 'retrying';
