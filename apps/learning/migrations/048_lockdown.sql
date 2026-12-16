-- Locked browser for assessments (Desmond, 2026-12-16: Chromebooks, iPads,
-- Windows and macOS; "apply this to all assessments as an option").
-- lockdown = students may only work on it inside Safe Exam Browser or a
-- managed Chromebook's kiosk. Not part of the assignment's versions, like
-- closes_at: changing it never conflicts with an editor that's open.
-- lockdown_quit = the code staff type to close Safe Exam Browser early.

ALTER TABLE assignments ADD COLUMN lockdown boolean NOT NULL DEFAULT false;
ALTER TABLE assignments ADD COLUMN lockdown_quit text;

-- Students the teacher let in without it (a broken device, an accommodation).
CREATE TABLE lockdown_exceptions (
  tenant_id text NOT NULL,
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id text NOT NULL,
  allowed_by text NOT NULL,
  allowed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, student_id)
);

-- One way in: made by a signed-in student, used once, cleared after a day.
-- Only a hash of the secret is kept. person = who they are and the one class.
CREATE TABLE lockdown_launches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('seb', 'kiosk')),
  secret_hash text NOT NULL UNIQUE,
  person jsonb NOT NULL,
  config_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX lockdown_launches_created ON lockdown_launches (created_at);
