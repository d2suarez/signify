-- Comments on part of a student's written work (gradebook plan, step 2).
--
-- owner: whose work, as in work_files: 's:<student id>', or 'g:<group id>'
-- when the text is a group's shared one (every member sees those).
--
-- A comment keeps the words it is about (quote), where they were (start_at,
-- end_at, characters into the text) and up to 32 characters on each side, so
-- it can be found again if the text changes, and is never shown on the wrong
-- words (src/lib/work-anchor.ts).
--
-- Students and parents get one only when the assignment is published, its
-- grades are released and the student has a grade on it
-- (src/lib/work-comments.ts). It holds no score, so it can be written after
-- a grading period has closed. Deleting sets removed_at.

CREATE TABLE work_comments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     text NOT NULL,
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  owner         text NOT NULL,
  author_id     text NOT NULL,
  body          text NOT NULL,
  quote         text NOT NULL,
  start_at      integer NOT NULL,
  end_at        integer NOT NULL,
  before_text   text NOT NULL DEFAULT '',
  after_text    text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz
);
CREATE INDEX work_comments_owner ON work_comments (tenant_id, assignment_id, owner) WHERE removed_at IS NULL;
