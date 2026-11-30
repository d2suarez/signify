-- Messages (redesign Phase 5; Desmond said yes to these tables on 2026-11-30).
-- Who may message whom is decided live by Signify ID (/api/v1/message-contacts)
-- on every send; these tables only keep what was said. The school keeps every
-- message: nothing here is ever deleted, and a message is never edited
-- (triggers refuse it). Names are the display names ID gave when the person
-- was added or wrote, like group sets keep them.

CREATE TABLE conversations (
  tenant_id          text NOT NULL,
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind               text NOT NULL DEFAULT 'direct' CHECK (kind IN ('direct', 'office')),
  -- the student it is about (a parent's child, a teacher's student), if any
  about_student_id   text,
  about_student_name text,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_message_at    timestamptz NOT NULL DEFAULT now(),
  flagged_at         timestamptz,
  flagged_by         text,
  flagged_by_name    text,
  flag_reason        text,
  flag_reviewed_at   timestamptz,
  flag_reviewed_by   text,
  flag_reviewed_name text
);
CREATE INDEX conversations_tenant ON conversations (tenant_id, last_message_at DESC);
CREATE INDEX conversations_office ON conversations (tenant_id, kind, last_message_at DESC);

CREATE TABLE conversation_people (
  tenant_id       text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  user_id         text NOT NULL,
  name            text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('student', 'parent', 'staff', 'office')),
  joined_at       timestamptz NOT NULL DEFAULT now(),
  last_read_at    timestamptz,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conversation_people_user ON conversation_people (tenant_id, user_id);

CREATE TABLE messages (
  tenant_id       text NOT NULL,
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  sender_id       text NOT NULL,
  sender_name     text NOT NULL,
  as_office       boolean NOT NULL DEFAULT false,
  body            text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation ON messages (conversation_id, created_at);

-- The review log: every opening of a conversation by an admin who is not in
-- it, every flag and every "reviewed". Append-only.
CREATE TABLE message_views (
  tenant_id       text NOT NULL,
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  viewer_id       text NOT NULL,
  viewer_name     text NOT NULL,
  action          text NOT NULL CHECK (action IN ('opened', 'flagged', 'reviewed')),
  at              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX message_views_conversation ON message_views (conversation_id, at);

-- Who on the office team is answering an office conversation.
CREATE TABLE office_claims (
  tenant_id       text NOT NULL,
  conversation_id uuid PRIMARY KEY REFERENCES conversations(id),
  claimed_by      text,
  claimed_name    text,
  how             text NOT NULL DEFAULT 'claimed' CHECK (how IN ('claimed', 'assigned')),
  assigned_by     text,
  at              timestamptz NOT NULL DEFAULT now(),
  done_at         timestamptz
);

-- A teacher's "Your message hours": only changes the note others see under
-- their reply box (Learning sends no notifications).
CREATE TABLE message_prefs (
  tenant_id      text NOT NULL,
  user_id        text NOT NULL,
  reply_within   text NOT NULL DEFAULT 'day' CHECK (reply_within IN ('same', 'day', 'two')),
  quiet_from     text NOT NULL DEFAULT '18:00',
  quiet_to       text NOT NULL DEFAULT '07:00',
  quiet_weekends boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE FUNCTION messages_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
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

CREATE TRIGGER messages_keep BEFORE UPDATE OR DELETE ON messages FOR EACH ROW EXECUTE FUNCTION messages_keep();
CREATE TRIGGER message_views_keep BEFORE UPDATE OR DELETE ON message_views FOR EACH ROW EXECUTE FUNCTION messages_keep();
CREATE TRIGGER conversations_keep BEFORE DELETE ON conversations FOR EACH ROW EXECUTE FUNCTION messages_keep();
