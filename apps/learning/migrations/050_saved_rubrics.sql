-- The rubric library (gradebook plan, step 2): a teacher's saved rubrics,
-- of either kind, used again on any assignment. An assignment always takes
-- its OWN copy (assignments.rubric, with new ids), so nothing here is ever
-- read when grading, and changing or deleting a saved rubric changes no
-- assignment and no grade.
--
-- standards: what each standard a row measures was called when it was
-- saved ({standards.id: {item, code, description}}), because standards
-- belong to one class: the class it is used in matches them by library
-- item, then by code.
--
-- Deleting sets archived: the owner's own list only. shared = the school's
-- other teachers may use it (never students or parents). owner_name is the
-- owner's display name when they last saved or shared it.

CREATE TABLE saved_rubrics (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  text NOT NULL,
  owner_id   text NOT NULL,
  owner_name text NOT NULL DEFAULT '',
  title      text NOT NULL,
  rubric     jsonb NOT NULL,
  standards  jsonb NOT NULL DEFAULT '{}'::jsonb,
  shared     boolean NOT NULL DEFAULT false,
  archived   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX saved_rubrics_owner ON saved_rubrics (tenant_id, owner_id) WHERE archived = false;
CREATE INDEX saved_rubrics_shared ON saved_rubrics (tenant_id) WHERE shared = true AND archived = false;
-- One live rubric per name per teacher, so "Replace it" always means one thing.
CREATE UNIQUE INDEX saved_rubrics_name ON saved_rubrics (tenant_id, owner_id, lower(title)) WHERE archived = false;
