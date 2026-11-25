-- Bell schedule (redesign Phase 4n; Desmond said yes to this migration on
-- 2026-11-25). One schedule per school: named periods with a wall-clock start
-- and end in the school's time zone, set by a school admin under School
-- settings. A class (section) may name the period it meets in, chosen by its
-- teacher, so Now and Up next can say "Period 3 · 10:00–10:45". A removed
-- period is archived, never deleted (classes keep pointing at it until their
-- teacher picks again; archived periods are shown to nobody).

CREATE TABLE bell_periods (
  tenant_id   text NOT NULL,
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  starts_at   text NOT NULL,  -- 'HH:MM', school time
  ends_at     text NOT NULL,
  position    integer NOT NULL DEFAULT 0,
  archived    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);
CREATE INDEX bell_periods_tenant ON bell_periods (tenant_id, archived, position);

ALTER TABLE courses ADD COLUMN bell_period_id uuid;
