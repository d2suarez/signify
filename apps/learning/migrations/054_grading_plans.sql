-- Grading plans and school control (gradebook plan step 3, Desmond
-- 2026-12-17). Adds columns and one table only: no weight, method, scale or
-- grade is changed, and a class with no plan works exactly as before.
-- Rules: src/lib/grading-policy.ts; one class: src/lib/class-grading.ts;
-- the school's setting and what a change would do: src/lib/policy-impact.ts.

-- The school's plans and who decides each setting (school-grading.ts, key 'plans').
ALTER TABLE school_settings DROP CONSTRAINT school_settings_key_check;
ALTER TABLE school_settings ADD CONSTRAINT school_settings_key_check
  CHECK (key IN ('scales', 'late', 'widgets', 'closing', 'plans'));

-- The plan a class follows (an id inside the school's setting; null = none).
-- The class keeps its OWN method, categories and weights: a change to the
-- plan never reaches a class by itself.
ALTER TABLE courses ADD COLUMN grading_plan text;
-- The class's letter scale where the school lets teachers pick: {"band": id}
-- or {"rows": [...]} (null = by the class's grade levels, as before). Not
-- courses.grade_band: those old picks must never come back by themselves.
ALTER TABLE courses ADD COLUMN scale_choice jsonb;
-- Which of the plan's categories this one is (null = the class's own).
ALTER TABLE grade_categories ADD COLUMN plan_category text;

-- Every change to how a class is graded: the whole of it before and after,
-- who and when. by_school = made by the school, not the class's teacher.
CREATE TABLE class_grading_changes (
  id               bigserial PRIMARY KEY,
  tenant_id        text NOT NULL,
  course_id        uuid NOT NULL REFERENCES courses(id),
  what             text NOT NULL CHECK (what IN ('plan', 'method', 'categories', 'scale', 'late', 'standards', 'school')),
  was              jsonb NOT NULL,
  became           jsonb NOT NULL,
  by_school        boolean NOT NULL DEFAULT false,
  changed_by       text NOT NULL,
  changed_by_name  text NOT NULL DEFAULT '',
  changed_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX class_grading_changes_course ON class_grading_changes (tenant_id, course_id, id DESC);

CREATE FUNCTION grading_changes_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The record of grading changes is never changed or deleted';
END $$;
CREATE TRIGGER class_grading_changes_keep BEFORE UPDATE OR DELETE ON class_grading_changes
  FOR EACH ROW EXECUTE FUNCTION grading_changes_keep();
