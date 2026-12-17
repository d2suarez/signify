-- The comment bank (gradebook plan, step 2): comments a teacher saved to use
-- again while grading. Private to its owner: no other teacher, student,
-- parent or admin reads it. Using one copies its words into the comment
-- being written, so nothing links back and changing the bank changes no grade.
--
-- Deleting sets archived. last_used_at puts the ones in use first.

CREATE TABLE saved_comments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    text NOT NULL,
  owner_id     text NOT NULL,
  body         text NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  archived     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- The same words are kept once per teacher (md5: a comment can be longer than an index row may be).
CREATE UNIQUE INDEX saved_comments_once ON saved_comments (tenant_id, owner_id, md5(lower(body))) WHERE archived = false;
