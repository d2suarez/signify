-- Comments on a handed-in photo or PDF page (gradebook plan, step 2): the same
-- comments as migration 053, about a point on a file instead of some words.
--
-- file_id + x, y: the file and the point, as fractions of the picture's or
-- page's width and height (0 to 1). page: the PDF's page, from 1 (null for a
-- photo). file_name is kept so a comment can still say what it was about
-- when the student has handed in other files since. For these, quote is ''.

ALTER TABLE work_comments ADD COLUMN file_id uuid REFERENCES work_files(id) ON DELETE CASCADE;
ALTER TABLE work_comments ADD COLUMN file_name text;
ALTER TABLE work_comments ADD COLUMN page integer CHECK (page >= 1);
ALTER TABLE work_comments ADD COLUMN x double precision CHECK (x BETWEEN 0 AND 1);
ALTER TABLE work_comments ADD COLUMN y double precision CHECK (y BETWEEN 0 AND 1);
ALTER TABLE work_comments ADD CONSTRAINT work_comments_place
  CHECK ((file_id IS NULL) = (x IS NULL) AND (file_id IS NULL) = (y IS NULL) AND (file_id IS NULL) = (file_name IS NULL) AND (page IS NULL OR file_id IS NOT NULL));
