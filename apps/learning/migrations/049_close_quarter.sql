-- Closing a grading period (gradebook plan step 1, Desmond 2026-12-17:
-- quarter grades are locked; a school admin may override; the earlier state
-- is kept and the admin records why). Adds tables only: no grade, weight or
-- period is changed, and nothing is closed until a school closes it.
-- Rules: src/lib/closing-rules.ts; reads: finals-store.ts; writes: closing.ts.

-- The grace window and automatic closing (school-grading.ts, key 'closing').
ALTER TABLE school_settings DROP CONSTRAINT school_settings_key_check;
ALTER TABLE school_settings ADD CONSTRAINT school_settings_key_check CHECK (key IN ('scales', 'late', 'widgets', 'closing'));

-- The day a period's dates were last set, so correcting an old date never
-- makes automatic closing shut a period at once. NULL = before this.
ALTER TABLE grading_periods ADD COLUMN dates_set_on date;

-- One row per closed period. closed_by 'auto' = the grace window ran out.
CREATE TABLE period_closes (
  period_id       uuid PRIMARY KEY REFERENCES grading_periods(id),
  tenant_id       text NOT NULL,
  closed_by       text NOT NULL,
  closed_by_name  text NOT NULL DEFAULT '',
  closed_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX period_closes_school ON period_closes (tenant_id);

-- What each class's finals were worked out with, every time it closes:
-- settings = method, categories with weights and drop lowest, scale, late
-- policy, standards settings and conversion; undated = work with no due date
-- and its grades as they stood (it counts in every period but stays editable).
CREATE TABLE period_class_closes (
  id         bigserial PRIMARY KEY,
  tenant_id  text NOT NULL,
  period_id  uuid NOT NULL REFERENCES grading_periods(id),
  course_id  uuid NOT NULL REFERENCES courses(id),
  version    int NOT NULL,
  settings   jsonb NOT NULL,
  undated    jsonb NOT NULL,
  closed_by  text NOT NULL,
  closed_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_id, course_id, version)
);
CREATE INDEX period_class_closes_course ON period_class_closes (tenant_id, course_id);

-- Every version of every student's final, oldest first. The newest is the
-- final. percent is unrounded (null = no grade). Never changed or deleted.
CREATE TABLE period_finals (
  id               bigserial PRIMARY KEY,
  tenant_id        text NOT NULL,
  period_id        uuid NOT NULL REFERENCES grading_periods(id),
  course_id        uuid NOT NULL REFERENCES courses(id),
  student_id       text NOT NULL,
  version          int NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('close', 'reclose', 'override')),
  percent          double precision,
  letter           text NOT NULL DEFAULT '',
  gpa              double precision,
  detail           jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason           text NOT NULL DEFAULT '',
  changed_by       text NOT NULL,
  changed_by_name  text NOT NULL DEFAULT '',
  changed_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_id, course_id, student_id, version),
  CHECK (kind <> 'override' OR btrim(reason) <> '')
);
CREATE INDEX period_finals_course ON period_finals (tenant_id, course_id, period_id);

CREATE FUNCTION finals_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Saved finals are never changed or deleted; add a new version';
END $$;
CREATE TRIGGER period_finals_keep BEFORE UPDATE OR DELETE ON period_finals FOR EACH ROW EXECUTE FUNCTION finals_keep();
CREATE TRIGGER period_class_closes_keep BEFORE UPDATE OR DELETE ON period_class_closes FOR EACH ROW EXECUTE FUNCTION finals_keep();

-- One class open again until a moment. period_ids = the period asked for and
-- the closed ones that share its days (its semester, its quarters).
CREATE TABLE period_reopenings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       text NOT NULL,
  course_id       uuid NOT NULL REFERENCES courses(id),
  period_id       uuid NOT NULL REFERENCES grading_periods(id),
  period_ids      jsonb NOT NULL,
  reason          text NOT NULL CHECK (btrim(reason) <> ''),
  use_current     boolean NOT NULL DEFAULT false,
  opened_by       text NOT NULL,
  opened_by_name  text NOT NULL DEFAULT '',
  opened_at       timestamptz NOT NULL DEFAULT now(),
  until           timestamptz NOT NULL,
  closed_by       text,
  closed_by_name  text,
  closed_at       timestamptz
);
CREATE INDEX period_reopenings_open ON period_reopenings (tenant_id, course_id) WHERE closed_at IS NULL;

-- A teacher asks for a class to be opened again; a school admin answers.
CREATE TABLE reopen_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         text NOT NULL,
  course_id         uuid NOT NULL REFERENCES courses(id),
  period_id         uuid NOT NULL REFERENCES grading_periods(id),
  reason            text NOT NULL CHECK (btrim(reason) <> ''),
  status            text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'refused', 'withdrawn')),
  asked_by          text NOT NULL,
  asked_by_name     text NOT NULL DEFAULT '',
  asked_at          timestamptz NOT NULL DEFAULT now(),
  answer            text NOT NULL DEFAULT '',
  answered_by       text,
  answered_by_name  text,
  answered_at       timestamptz
);
CREATE UNIQUE INDEX reopen_requests_one ON reopen_requests (course_id, period_id) WHERE status = 'waiting';
CREATE INDEX reopen_requests_school ON reopen_requests (tenant_id, status);

-- What each FACTS file held ({student: {whole, letter}}), so a final changed
-- afterwards can say "Changed since export".
CREATE TABLE facts_exports (
  id           bigserial PRIMARY KEY,
  tenant_id    text NOT NULL,
  course_id    uuid NOT NULL REFERENCES courses(id),
  period_id    uuid NOT NULL REFERENCES grading_periods(id) ON DELETE CASCADE,
  grades       jsonb NOT NULL,
  exported_by  text NOT NULL,
  exported_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX facts_exports_course ON facts_exports (tenant_id, course_id, period_id, id DESC);

-- When a teacher last looked at a class's finals (the home page's notice).
CREATE TABLE finals_seen (
  tenant_id  text NOT NULL,
  user_id    text NOT NULL,
  course_id  uuid NOT NULL REFERENCES courses(id),
  period_id  uuid NOT NULL REFERENCES grading_periods(id) ON DELETE CASCADE,
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, course_id, period_id)
);
