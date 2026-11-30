"use server";

import { redirect } from "next/navigation";
import { messagesMe } from "@/lib/message-access";
import { myChildren } from "@/lib/auth";
import { canStart, canSend, canWriteOffice, canRead, cleanBody, checkHours, type PersonKind } from "@/lib/message-rules";
import {
  startDirect, startOffice, send, loadConv, shapeOf, claim, assign, release, setDone, flag, logView, saveHours, isId,
} from "@/lib/messages";

/**
 * Messages' forms (redesign Phase 5). Every one re-checks the rules with
 * the person's live contacts from Signify ID; nothing here trusts a hidden
 * field for who someone is or what they may do.
 */

const go = (path: string, err?: string): never => redirect(err ? `${path}${path.includes("?") ? "&" : "?"}err=${err}` : path);
const myKind = (k: string): PersonKind => (k === "student" ? "student" : k === "parent" ? "parent" : "staff");

export async function startMessage(f: FormData) {
  const m = await messagesMe();
  if (!m) return go("/messages");
  if (!m.ok) return go("/messages?new=1", "id");
  const body = cleanBody(f.get("body"));
  const to = f.getAll("to").map(String).filter(Boolean);
  if (!body) return go(`/messages?new=1${to[0] ? `&to=${encodeURIComponent(to[0])}` : ""}`, "empty");
  const kind = myKind(m.contacts.kind);

  if (to.includes("office") && to.length > 1) return go("/messages?new=1", "officeAlone");
  if (to.length === 1 && to[0] === "office") {
    if (!canWriteOffice(m.contacts)) return go("/messages?new=1", "notAllowed");
    const child = String(f.get("about") || "");
    // a parent may say which child it is about: only one of their own, as Signify ID lists them
    const kid = child ? (await myChildren()).children.find((k) => k.id === child) : undefined;
    const about = kid ? { id: kid.id, name: kid.display_name } : null;
    const id = await startOffice(m.v, kind, about, body);
    return go(`/messages?c=${id}`);
  }

  const r = canStart(m.contacts, m.me.id, to);
  if (!r.ok) return go("/messages?new=1", r.problem);
  // What it is about: a parent's child (from the teacher they picked) or the child of the parent a teacher picked.
  let about: { id: string; name: string } | null = null;
  const parentPick = r.people.find((p) => p.kind === "parent");
  if (m.contacts.kind === "parent") {
    const childId = r.people.find((p) => p.childId)?.childId;
    const name = childId ? (await myChildren()).children.find((k) => k.id === childId)?.display_name : undefined;
    if (childId && name) about = { id: childId, name };
  } else if (parentPick?.childId) {
    const p = m.contacts.parents.find((x) => x.id === parentPick.id);
    const child = p?.children.find((k) => k.id === parentPick.childId);
    if (child) about = { id: child.id, name: child.display_name };
  }
  const id = await startDirect(m.v, kind, r.people, about, body);
  return go(`/messages?c=${id}`);
}

export async function sendMessage(f: FormData) {
  const m = await messagesMe();
  const cid = String(f.get("c") || "");
  if (!m || !isId(cid)) return go("/messages");
  const back = `/messages?c=${cid}`;
  if (!m.ok) return go(back, "id");
  const loaded = await loadConv(m.me.tenantId, cid);
  if (!loaded) return go("/messages");
  const shape = shapeOf(loaded.conv, loaded.people);
  if (!canSend(m.contacts, m.me.id, shape)) return go(back, "notAllowed");
  const body = cleanBody(f.get("body"));
  if (!body) return go(back, "empty");
  const inIt = loaded.people.some((p) => p.userId === m.me.id && p.kind !== "office");
  const asOffice = loaded.conv.kind === "office" && !inIt;
  await send(m.v, cid, body, asOffice);

  // "Also send to <student>'s parents": the same words in the teacher's own conversation with those parents.
  if (f.get("alsoParents") && loaded.conv.kind === "direct") {
    const student = loaded.people.find((p) => p.kind === "student");
    if (student && m.contacts.kind === "staff") {
      const parents = m.contacts.parents.filter((p) => p.children.some((k) => k.id === student.userId)).map((p) => p.id);
      const r = canStart(m.contacts, m.me.id, parents);
      if (r.ok) await startDirect(m.v, "staff", r.people, { id: student.userId, name: student.name }, body);
    }
  }
  return go(back);
}

/** Office inbox: claim, put back, assign, done, open again. The office team only. */
export async function officeAction(f: FormData) {
  const m = await messagesMe();
  const cid = String(f.get("c") || "");
  if (!m || !isId(cid)) return go("/messages");
  const back = `/messages?c=${cid}`;
  const loaded = await loadConv(m.me.tenantId, cid);
  if (!loaded || loaded.conv.kind !== "office" || !m.officeTeam) return go("/messages");
  const op = String(f.get("op") || "");
  if (op === "claim") await claim(m.v, cid);
  else if (op === "release") await release(m.v, cid);
  else if (op === "done") await setDone(m.v, cid, true);
  else if (op === "open") await setDone(m.v, cid, false);
  else if (op === "assign") {
    const to = String(f.get("to") || "");
    const who = m.contacts.staff.find((s) => s.id === to && s.office_team);
    if (!who) return go(back, "notAllowed");
    await assign(m.v, cid, { id: who.id, name: who.display_name });
  }
  return go(back);
}

/** Anyone in a conversation may ask the school to look at it. */
export async function flagConversation(f: FormData) {
  const m = await messagesMe();
  const cid = String(f.get("c") || "");
  if (!m || !isId(cid)) return go("/messages");
  const loaded = await loadConv(m.me.tenantId, cid);
  if (!loaded || !canRead(m.contacts, m.me.id, shapeOf(loaded.conv, loaded.people))) return go("/messages");
  const reason = String(f.get("reason") || "").trim().slice(0, 300);
  await flag(m.v, cid, reason);
  return go(`/messages?c=${cid}&flagged=1`);
}

/** A school admin opens a conversation they are not in (logged first), or marks a flagged one reviewed. */
export async function reviewAction(f: FormData) {
  const m = await messagesMe();
  const cid = String(f.get("c") || "");
  if (!m || !m.admin || !isId(cid)) return go("/messages");
  const loaded = await loadConv(m.me.tenantId, cid);
  if (!loaded) return go("/messages?review=1");
  const op = String(f.get("op") || "");
  await logView(m.v, cid, op === "reviewed" ? "reviewed" : "opened");
  return go(`/messages?review=1&c=${cid}`);
}

/** A teacher's (any staff member's) "Your message hours". */
export async function saveMessageHours(f: FormData) {
  const m = await messagesMe();
  const back = String(f.get("back") || "/messages");
  const safe = back.startsWith("/messages") ? back : "/messages";
  if (!m || m.contacts.kind !== "staff") return go(safe);
  const h = checkHours({ replyWithin: f.get("replyWithin"), quietFrom: f.get("quietFrom"), quietTo: f.get("quietTo"), quietWeekends: f.get("quietWeekends") });
  if (!h) return go(safe, "hours");
  await saveHours(m.me.tenantId, m.me.id, h);
  return go(safe.includes("saved=") ? safe : `${safe}${safe.includes("?") ? "&" : "?"}saved=hours`);
}
