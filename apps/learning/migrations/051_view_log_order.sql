-- The review log's order (message_views, migration 046): two entries can
-- carry the same time, so each also gets a number in the order it was
-- written. Existing rows keep their times and are numbered as they are
-- stored; the log stays append-only.
ALTER TABLE message_views ADD COLUMN seq bigserial;
