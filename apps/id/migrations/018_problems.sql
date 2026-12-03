-- ===================================================================
-- Problems: Signify ID's own failures, for the console (2026-12-02)
--
-- When an audit write, an email, a backup, an off-site copy or the hourly
-- maintenance job fails, the server log says so, but nobody reads the server
-- log. Each failure also lands here, and platform admins see a count on the
-- console's Problems page.
--
-- Field names and error text only, never personal details: the message is
-- written by the code, not copied from a request. Rows are deleted after 30
-- days (maintenance.js). Numbered 018 because 017 is the email work.
-- ===================================================================

CREATE TABLE problems (
  id      bigserial PRIMARY KEY,
  ts      timestamptz NOT NULL DEFAULT now(),
  source  text NOT NULL,
  message text NOT NULL
);

CREATE INDEX problems_ts_idx ON problems (ts DESC);
