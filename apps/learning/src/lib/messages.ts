import { getDb, type Queryable, type Row } from "./db";
import type { Person, PersonKind, ConvKind, ConvShape, MessageHours, ReplyWithin } from "./message-rules";
import { DEFAULT_HOURS } from "./message-rules";

/**
 * Messages, kept by the school (migration 046). Who may write to whom is
 * decided by the caller with message-rules.ts and live contacts from Signify
 * ID; this file only stores and reads. Nothing is ever deleted or edited
 * (triggers refuse it); every query is limited to the viewer's school.
 */

export type Viewer = { tenantId: string; userId: string; name: string };

export type Conv = {
  id: string; kind: ConvKind;
  aboutStudentId: string | null; aboutStudentName: string | null;
  createdBy: string; createdAt: string; lastMessageAt: string;
  flaggedAt: string | null; flaggedByName: string | null; flagReason: string | null;
  flagReviewedAt: string | null; flagReviewedName: string | null;
};
export type ConvPerson = { userId: string; name: string; kind: PersonKind | "office"; lastReadAt: string | null };
export type Msg = { id: string; senderId: string; senderName: string; asOffice: boolean; body: string; createdAt: string };
export type Claim = { claimedBy: string | null; claimedName: string | null; how: "claimed" | "assigned"; at: string; doneAt: string | null } | null;
export type View = { viewerName: string; action: "opened" | "flagged" | "reviewed"; at: string };

const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

function toConv(r: Row): Conv {
  return {
    id: String(r.id), kind: r.kind as ConvKind,
    aboutStudentId: (r.about_student_id as string) ?? null, aboutStudentName: (r.about_student_name as string) ?? null,
    createdBy: String(r.created_by), createdAt: iso(r.created_at)!, lastMessageAt: iso(r.last_message_at)!,
    flaggedAt: iso(r.flagged_at), flaggedByName: (r.flagged_by_name as string) ?? null, flagReason: (r.flag_reason as string) ?? null,
    flagReviewedAt: iso(r.flag_reviewed_at), flagReviewedName: (r.flag_reviewed_name as string) ?? null,
  };
}
const toPerson = (r: Row): ConvPerson => ({ userId: String(r.user_id), name: String(r.name), kind: r.kind as ConvPerson["kind"], lastReadAt: iso(r.last_read_at) });
const toMsg = (r: Row): Msg => ({ id: String(r.id), senderId: String(r.sender_id), senderName: String(r.sender_name), asOffice: !!r.as_office, body: String(r.body), createdAt: iso(r.created_at)! });
const toClaim = (r: Row | undefined): Claim => r ? { claimedBy: (r.claimed_by as string) ?? null, claimedName: (r.claimed_name as string) ?? null, how: r.how as "claimed" | "assigned", at: iso(r.at)!, doneAt: iso(r.done_at) } : null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

export async function loadConv(tenantId: string, id: string): Promise<{ conv: Conv; people: ConvPerson[]; claim: Claim } | null> {
  if (!isId(id)) return null;
  const db = await getDb();
  const [c] = await db.query("SELECT * FROM conversations WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
  if (!c) return null;
  const people = (await db.query("SELECT * FROM conversation_people WHERE tenant_id = $1 AND conversation_id = $2 ORDER BY joined_at", [tenantId, id])).map(toPerson);
  const [claim] = await db.query("SELECT * FROM office_claims WHERE tenant_id = $1 AND conversation_id = $2", [tenantId, id]);
  return { conv: toConv(c), people, claim: toClaim(claim) };
}

export const shapeOf = (conv: Conv, people: ConvPerson[]): ConvShape => ({ kind: conv.kind, createdBy: conv.createdBy, people: people.map((p) => ({ userId: p.userId, kind: p.kind })) });

export async function messagesOf(tenantId: string, convId: string, limit = 500): Promise<Msg[]> {
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM (SELECT * FROM messages WHERE tenant_id = $1 AND conversation_id = $2 ORDER BY created_at DESC LIMIT $3) m ORDER BY created_at",
    [tenantId, convId, limit]);
  return rows.map(toMsg);
}

export type InboxItem = { conv: Conv; people: ConvPerson[]; last: Msg | null; unread: boolean; claim: Claim };

/**
 * The viewer's conversations, newest first: the ones they are in, and (for
 * the office team) every office conversation. `q` searches names and words.
 */
export async function inbox(v: Viewer, opts: { officeTeam: boolean; q?: string; limit?: number }): Promise<InboxItem[]> {
  const db = await getDb();
  const q = (opts.q || "").trim().slice(0, 80);
  const like = q ? `%${q.replace(/[%_\\]/g, (ch) => "\\" + ch)}%` : null;
  const convs = (await db.query(
    `SELECT c.* FROM conversations c
      WHERE c.tenant_id = $1
        AND (EXISTS (SELECT 1 FROM conversation_people p WHERE p.conversation_id = c.id AND p.user_id = $2 AND p.kind <> 'office')
             OR ($3 AND c.kind = 'office'))
        AND ($4::text IS NULL
             OR EXISTS (SELECT 1 FROM conversation_people p WHERE p.conversation_id = c.id AND p.name ILIKE $4)
             OR c.about_student_name ILIKE $4
             OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.body ILIKE $4))
      ORDER BY c.last_message_at DESC LIMIT $5`,
    [v.tenantId, v.userId, opts.officeTeam, like, opts.limit ?? 200])).map(toConv);
  return withDetails(v, convs);
}

async function withDetails(v: Viewer, convs: Conv[]): Promise<InboxItem[]> {
  if (!convs.length) return [];
  const db = await getDb();
  const ids = convs.map((c) => c.id);
  const [people, lasts, others, claims] = await Promise.all([
    db.query("SELECT * FROM conversation_people WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[]) ORDER BY joined_at", [v.tenantId, ids]),
    db.query("SELECT DISTINCT ON (conversation_id) * FROM messages WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[]) ORDER BY conversation_id, created_at DESC", [v.tenantId, ids]),
    // newest message by someone else (for an office conversation: not by the office)
    db.query(
      `SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.tenant_id = $1 AND m.conversation_id = ANY($2::uuid[]) AND m.sender_id <> $3
          AND NOT (c.kind = 'office' AND m.as_office AND NOT EXISTS (SELECT 1 FROM conversation_people p WHERE p.conversation_id = c.id AND p.user_id = $3 AND p.kind <> 'office'))
        ORDER BY m.conversation_id, m.created_at DESC`, [v.tenantId, ids, v.userId]),
    db.query("SELECT * FROM office_claims WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[])", [v.tenantId, ids]),
  ]);
  return convs.map((conv) => {
    const ps = people.filter((p) => String(p.conversation_id) === conv.id).map(toPerson);
    const mine = ps.find((p) => p.userId === v.userId);
    const last = lasts.find((m) => String(m.conversation_id) === conv.id);
    const other = others.find((m) => String(m.conversation_id) === conv.id);
    const otherAt = other ? new Date(other.created_at as string).getTime() : 0;
    const readAt = mine?.lastReadAt ? new Date(mine.lastReadAt).getTime() : 0;
    return {
      conv, people: ps, last: last ? toMsg(last) : null,
      unread: otherAt > readAt,
      claim: toClaim(claims.find((c) => String(c.conversation_id) === conv.id)),
    };
  });
}

/** How many conversations have something new for the viewer (the Messages tab's count). */
export async function unreadCount(v: Viewer, officeTeam: boolean): Promise<number> {
  const db = await getDb();
  const [r] = await db.query(
    `SELECT COUNT(*)::int AS n FROM conversations c
       LEFT JOIN conversation_people me ON me.conversation_id = c.id AND me.user_id = $2
      WHERE c.tenant_id = $1
        AND ((me.user_id IS NOT NULL AND me.kind <> 'office') OR ($3 AND c.kind = 'office'))
        AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> $2
                     AND (me.last_read_at IS NULL OR m.created_at > me.last_read_at)
                     AND NOT (c.kind = 'office' AND m.as_office AND (me.user_id IS NULL OR me.kind = 'office')))
        AND NOT (c.kind = 'office' AND (me.user_id IS NULL OR me.kind = 'office')
                 AND EXISTS (SELECT 1 FROM office_claims oc WHERE oc.conversation_id = c.id AND (oc.done_at IS NOT NULL OR (oc.claimed_by IS NOT NULL AND oc.claimed_by <> $2))))`,
    [v.tenantId, v.userId, officeTeam]);
  return Number(r?.n ?? 0);
}

/** The viewer has read the conversation up to now. An office-team member reading an office conversation gets an 'office' row. */
export async function markRead(v: Viewer, convId: string, asOffice: boolean): Promise<void> {
  const db = await getDb();
  if (asOffice) {
    await db.query(
      `INSERT INTO conversation_people (tenant_id, conversation_id, user_id, name, kind, last_read_at) VALUES ($1, $2, $3, $4, 'office', now())
       ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = now()`, [v.tenantId, convId, v.userId, v.name]);
  } else {
    await db.query("UPDATE conversation_people SET last_read_at = now() WHERE tenant_id = $1 AND conversation_id = $2 AND user_id = $3", [v.tenantId, convId, v.userId]);
  }
}

async function addMessage(q: Queryable, v: Viewer, convId: string, body: string, asOffice: boolean): Promise<string> {
  const [m] = await q.query(
    "INSERT INTO messages (tenant_id, conversation_id, sender_id, sender_name, as_office, body) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at",
    [v.tenantId, convId, v.userId, v.name, asOffice, body]);
  await q.query("UPDATE conversations SET last_message_at = $3 WHERE tenant_id = $1 AND id = $2", [v.tenantId, convId, m.created_at]);
  await q.query("UPDATE conversation_people SET last_read_at = $4 WHERE tenant_id = $1 AND conversation_id = $2 AND user_id = $3", [v.tenantId, convId, v.userId, m.created_at]);
  return String(m.id);
}

export type About = { id: string; name: string } | null;

/**
 * A direct conversation with these people (already checked by canStart),
 * or the one that already holds exactly the same people about the same
 * student; the message goes into it.
 */
export async function startDirect(v: Viewer, myKind: PersonKind, people: Person[], about: About, body: string): Promise<string> {
  const db = await getDb();
  const all = [v.userId, ...people.map((p) => p.id)].sort();
  return db.tx(async (q) => {
    const found = await q.query(
      `SELECT c.id FROM conversations c
        WHERE c.tenant_id = $1 AND c.kind = 'direct' AND c.about_student_id IS NOT DISTINCT FROM $3
          AND (SELECT array_agg(p.user_id ORDER BY p.user_id) FROM conversation_people p WHERE p.conversation_id = c.id AND p.kind <> 'office') = $2::text[]
        ORDER BY c.last_message_at DESC LIMIT 1`, [v.tenantId, all, about?.id ?? null]);
    let id = found[0] ? String(found[0].id) : "";
    if (!id) {
      const [c] = await q.query(
        "INSERT INTO conversations (tenant_id, kind, about_student_id, about_student_name, created_by) VALUES ($1, 'direct', $2, $3, $4) RETURNING id",
        [v.tenantId, about?.id ?? null, about?.name ?? null, v.userId]);
      id = String(c.id);
      await q.query("INSERT INTO conversation_people (tenant_id, conversation_id, user_id, name, kind) VALUES ($1, $2, $3, $4, $5)", [v.tenantId, id, v.userId, v.name, myKind]);
      for (const p of people) {
        await q.query("INSERT INTO conversation_people (tenant_id, conversation_id, user_id, name, kind) VALUES ($1, $2, $3, $4, $5)", [v.tenantId, id, p.id, p.name, p.kind]);
      }
    }
    await addMessage(q, v, id, body, false);
    return id;
  });
}

/** A new conversation with the school office (a parent or staff; checked by canWriteOffice). */
export async function startOffice(v: Viewer, myKind: PersonKind, about: About, body: string): Promise<string> {
  const db = await getDb();
  return db.tx(async (q) => {
    const [c] = await q.query(
      "INSERT INTO conversations (tenant_id, kind, about_student_id, about_student_name, created_by) VALUES ($1, 'office', $2, $3, $4) RETURNING id",
      [v.tenantId, about?.id ?? null, about?.name ?? null, v.userId]);
    const id = String(c.id);
    await q.query("INSERT INTO conversation_people (tenant_id, conversation_id, user_id, name, kind) VALUES ($1, $2, $3, $4, $5)", [v.tenantId, id, v.userId, v.name, myKind]);
    await addMessage(q, v, id, body, false);
    return id;
  });
}

/** A message into a conversation (the caller checked canSend). `asOffice`: an office-team reply, sent as "School office". */
export async function send(v: Viewer, convId: string, body: string, asOffice: boolean): Promise<string> {
  const db = await getDb();
  return db.tx(async (q) => {
    if (asOffice) {
      await q.query(
        `INSERT INTO conversation_people (tenant_id, conversation_id, user_id, name, kind) VALUES ($1, $2, $3, $4, 'office')
         ON CONFLICT (conversation_id, user_id) DO NOTHING`, [v.tenantId, convId, v.userId, v.name]);
      // whoever answers first has it, unless someone else already does
      await q.query(
        `INSERT INTO office_claims (tenant_id, conversation_id, claimed_by, claimed_name) VALUES ($1, $2, $3, $4)
         ON CONFLICT (conversation_id) DO UPDATE SET claimed_by = EXCLUDED.claimed_by, claimed_name = EXCLUDED.claimed_name, how = 'claimed', at = now(), done_at = NULL
         WHERE office_claims.claimed_by IS NULL`, [v.tenantId, convId, v.userId, v.name]);
    }
    else await q.query("UPDATE office_claims SET done_at = NULL WHERE tenant_id = $1 AND conversation_id = $2", [v.tenantId, convId]);
    return addMessage(q, v, convId, body, asOffice);
  });
}

// ---------- office inbox claims ----------

export async function claim(v: Viewer, convId: string): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO office_claims (tenant_id, conversation_id, claimed_by, claimed_name, how) VALUES ($1, $2, $3, $4, 'claimed')
     ON CONFLICT (conversation_id) DO UPDATE SET claimed_by = EXCLUDED.claimed_by, claimed_name = EXCLUDED.claimed_name, how = 'claimed', assigned_by = NULL, at = now(), done_at = NULL`,
    [v.tenantId, convId, v.userId, v.name]);
}

export async function assign(v: Viewer, convId: string, to: { id: string; name: string }): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO office_claims (tenant_id, conversation_id, claimed_by, claimed_name, how, assigned_by) VALUES ($1, $2, $3, $4, 'assigned', $5)
     ON CONFLICT (conversation_id) DO UPDATE SET claimed_by = EXCLUDED.claimed_by, claimed_name = EXCLUDED.claimed_name, how = 'assigned', assigned_by = EXCLUDED.assigned_by, at = now(), done_at = NULL`,
    [v.tenantId, convId, to.id, to.name, v.userId]);
}

/** Put back: nobody has it. */
export async function release(v: Viewer, convId: string): Promise<void> {
  const db = await getDb();
  await db.query("UPDATE office_claims SET claimed_by = NULL, claimed_name = NULL, how = 'claimed', assigned_by = NULL, at = now(), done_at = NULL WHERE tenant_id = $1 AND conversation_id = $2", [v.tenantId, convId]);
}

/** Done (or open again with `open`). A done conversation reopens when the person writes again (see unread). */
export async function setDone(v: Viewer, convId: string, done: boolean): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO office_claims (tenant_id, conversation_id, claimed_by, claimed_name, done_at) VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END)
     ON CONFLICT (conversation_id) DO UPDATE SET done_at = CASE WHEN $5 THEN now() END`,
    [v.tenantId, convId, v.userId, v.name, done]);
}

export type OfficeCounts = { open: number; taken: number; doneToday: number };
export async function officeCounts(tenantId: string, today: string): Promise<OfficeCounts> {
  const db = await getDb();
  const [r] = await db.query(
    `SELECT COUNT(*) FILTER (WHERE oc.conversation_id IS NULL OR (oc.claimed_by IS NULL AND oc.done_at IS NULL))::int AS open,
            COUNT(*) FILTER (WHERE oc.claimed_by IS NOT NULL AND oc.done_at IS NULL)::int AS taken,
            COUNT(*) FILTER (WHERE oc.done_at IS NOT NULL AND (oc.done_at AT TIME ZONE 'America/New_York')::date = $2::date)::int AS done_today
       FROM conversations c LEFT JOIN office_claims oc ON oc.conversation_id = c.id
      WHERE c.tenant_id = $1 AND c.kind = 'office'`, [tenantId, today]);
  return { open: Number(r?.open ?? 0), taken: Number(r?.taken ?? 0), doneToday: Number(r?.done_today ?? 0) };
}

// ---------- flags and admin review ----------

export async function flag(v: Viewer, convId: string, reason: string): Promise<void> {
  const db = await getDb();
  await db.tx(async (q) => {
    await q.query(
      "UPDATE conversations SET flagged_at = now(), flagged_by = $3, flagged_by_name = $4, flag_reason = $5, flag_reviewed_at = NULL, flag_reviewed_by = NULL, flag_reviewed_name = NULL WHERE tenant_id = $1 AND id = $2",
      [v.tenantId, convId, v.userId, v.name, reason.slice(0, 300)]);
    await q.query("INSERT INTO message_views (tenant_id, conversation_id, viewer_id, viewer_name, action) VALUES ($1, $2, $3, $4, 'flagged')", [v.tenantId, convId, v.userId, v.name]);
  });
}

/** An admin opened a conversation they are not in: always written to the log first. */
export async function logView(v: Viewer, convId: string, action: "opened" | "reviewed"): Promise<void> {
  const db = await getDb();
  await db.tx(async (q) => {
    await q.query("INSERT INTO message_views (tenant_id, conversation_id, viewer_id, viewer_name, action) VALUES ($1, $2, $3, $4, $5)", [v.tenantId, convId, v.userId, v.name, action]);
    if (action === "reviewed") {
      await q.query("UPDATE conversations SET flag_reviewed_at = now(), flag_reviewed_by = $3, flag_reviewed_name = $4 WHERE tenant_id = $1 AND id = $2 AND flagged_at IS NOT NULL",
        [v.tenantId, convId, v.userId, v.name]);
    }
  });
}

/** Has this viewer opened it (logged) in the last hour? Then the review gate is not shown again. */
export async function openedRecently(v: Viewer, convId: string): Promise<boolean> {
  const db = await getDb();
  const r = await db.query("SELECT 1 FROM message_views WHERE tenant_id = $1 AND conversation_id = $2 AND viewer_id = $3 AND action = 'opened' AND at > now() - interval '1 hour' LIMIT 1", [v.tenantId, convId, v.userId]);
  return r.length > 0;
}

export async function viewsOf(tenantId: string, convId: string): Promise<View[]> {
  const db = await getDb();
  return (await db.query("SELECT viewer_name, action, at FROM message_views WHERE tenant_id = $1 AND conversation_id = $2 ORDER BY at DESC, seq DESC LIMIT 100", [tenantId, convId]))
    .map((r) => ({ viewerName: String(r.viewer_name), action: r.action as View["action"], at: iso(r.at)! }));
}

export type ReviewRow = { conv: Conv; people: ConvPerson[]; count: number };

/** Every conversation of the school for review: who and when, never the words (those open only through the logged gate). */
export async function reviewList(tenantId: string, opts: { q?: string; flagged?: boolean; limit?: number }): Promise<ReviewRow[]> {
  const db = await getDb();
  const q = (opts.q || "").trim().slice(0, 80);
  const like = q ? `%${q.replace(/[%_\\]/g, (ch) => "\\" + ch)}%` : null;
  const convs = (await db.query(
    `SELECT c.*, (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id) AS n FROM conversations c
      WHERE c.tenant_id = $1 AND ($2::boolean IS NOT TRUE OR c.flagged_at IS NOT NULL)
        AND ($3::text IS NULL OR c.about_student_name ILIKE $3
             OR EXISTS (SELECT 1 FROM conversation_people p WHERE p.conversation_id = c.id AND p.name ILIKE $3))
      ORDER BY (c.flagged_at IS NOT NULL AND c.flag_reviewed_at IS NULL) DESC, c.last_message_at DESC LIMIT $4`,
    [tenantId, opts.flagged ?? false, like, opts.limit ?? 100]));
  if (!convs.length) return [];
  const people = await db.query("SELECT * FROM conversation_people WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[]) ORDER BY joined_at", [tenantId, convs.map((c) => c.id)]);
  return convs.map((c) => ({ conv: toConv(c), count: Number(c.n), people: people.filter((p) => String(p.conversation_id) === String(c.id)).map(toPerson) }));
}

export async function flaggedWaiting(tenantId: string): Promise<number> {
  const db = await getDb();
  const [r] = await db.query("SELECT COUNT(*)::int AS n FROM conversations WHERE tenant_id = $1 AND flagged_at IS NOT NULL AND flag_reviewed_at IS NULL", [tenantId]);
  return Number(r?.n ?? 0);
}

// ---------- a teacher's message hours ----------

export async function hoursOf(tenantId: string, userIds: string[]): Promise<Map<string, MessageHours>> {
  const out = new Map<string, MessageHours>();
  if (!userIds.length) return out;
  const db = await getDb();
  for (const r of await db.query("SELECT * FROM message_prefs WHERE tenant_id = $1 AND user_id = ANY($2::text[])", [tenantId, userIds])) {
    out.set(String(r.user_id), { replyWithin: r.reply_within as ReplyWithin, quietFrom: String(r.quiet_from), quietTo: String(r.quiet_to), quietWeekends: !!r.quiet_weekends });
  }
  return out;
}

export async function hoursFor(tenantId: string, userId: string): Promise<MessageHours> {
  return (await hoursOf(tenantId, [userId])).get(userId) ?? DEFAULT_HOURS;
}

export async function saveHours(tenantId: string, userId: string, h: MessageHours): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO message_prefs (tenant_id, user_id, reply_within, quiet_from, quiet_to, quiet_weekends) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tenant_id, user_id) DO UPDATE SET reply_within = $3, quiet_from = $4, quiet_to = $5, quiet_weekends = $6, updated_at = now()`,
    [tenantId, userId, h.replyWithin, h.quietFrom, h.quietTo, h.quietWeekends]);
}
