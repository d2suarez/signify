-- Logging gaps (audit 2026-12-02).
--
-- 1. attendance_history: every change to an attendance mark, oldest first,
--    like grade_history for grades. Attendance is part of the education
--    record: no mark is changed (or taken back) without a trace. status NULL
--    = the mark was taken back (the seating slide's second tap). No foreign
--    key to courses, so the history outlives anything removed later.
-- 2. grade_history no longer cascades away with its assignment: the rows
--    stay (and stay in the backup) if an assignment row is ever deleted
--    outright. Assignments are normally archived, never deleted.
-- 3. audit_log: the school's activity log (deletes, downloads and exports of
--    student work and grades, previews, school settings, LTI tools, answer
--    keys, assignment locks). School admins read it at /school/activity.
--    Names are the display names ID gave at the time, like group sets.
-- 4. message_views stays append-only, except the daily retention sweep may
--    delete rows older than two years (retention.js).

CREATE TABLE attendance_history (
  id          bigserial PRIMARY KEY,
  tenant_id   text NOT NULL,
  course_id   uuid NOT NULL,
  day         date NOT NULL,
  student_id  text NOT NULL,
  status      text CHECK (status IN ('present', 'absent', 'tardy', 'excused')),
  note        text NOT NULL DEFAULT '',
  changed_by  text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attendance_history_mark ON attendance_history (tenant_id, course_id, day, student_id);

-- Every mark there is today becomes its own first history row.
INSERT INTO attendance_history (tenant_id, course_id, day, student_id, status, note, changed_by, changed_at)
  SELECT tenant_id, course_id, day, student_id, status, note, marked_by, marked_at FROM attendance;

ALTER TABLE grade_history DROP CONSTRAINT IF EXISTS grade_history_assignment_id_fkey;

CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  tenant_id    text NOT NULL,
  actor_id     text NOT NULL,
  actor_name   text NOT NULL DEFAULT '',
  action       text NOT NULL,
  target_type  text NOT NULL DEFAULT '',
  target_id    text NOT NULL DEFAULT '',
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_log_school ON audit_log (tenant_id, id DESC);
CREATE INDEX audit_log_actor ON audit_log (tenant_id, actor_id, id DESC);
CREATE INDEX audit_log_at ON audit_log (at);

CREATE OR REPLACE FUNCTION messages_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- The retention sweep: review-log rows older than two years only.
    -- (nested: plpgsql may read OLD.at even when the first test fails, and other tables have no "at")
    IF TG_TABLE_NAME = 'message_views' THEN
      IF OLD.at < now() - interval '2 years' THEN
        RETURN OLD;
      END IF;
    END IF;
    RAISE EXCEPTION 'The school keeps every message: % rows are never deleted', TG_TABLE_NAME;
  END IF;
  IF TG_TABLE_NAME = 'message_views' THEN
    RAISE EXCEPTION 'The review log is never changed';
  END IF;
  IF TG_TABLE_NAME = 'messages' THEN
    IF NEW.body IS DISTINCT FROM OLD.body OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
       OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'A message is never edited';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE INDEX writing_events_at ON writing_events (at) WHERE body <> '';
CREATE INDEX quiz_events_at ON quiz_events (at) WHERE body <> '';
CREATE INDEX message_views_at ON message_views (at);
CREATE INDEX post_edits_at ON post_edits (edited_at);
