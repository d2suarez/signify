"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { finalsAccess, isSchoolAdmin, studentsOf } from "@/lib/access";
import { readMe, type Me } from "@/lib/auth";
import { actorOf, audit } from "@/lib/audit";
import {
  answerRequest, askReopen, changeFinal, closeAgain, closePeriod, reopenClass, settle, withdrawRequest, type Actor,
} from "@/lib/closing";
import { saveClosing } from "@/lib/school-grading";

/**
 * The forms for closing a grading period, opening a class again, changing a
 * final and asking for either. Who may do what is decided here from the
 * live sign-in and again in closing.ts; every answer goes back to one of
 * our own pages, never to an address from the form.
 */

const text = (f: FormData, k: string) => String(f.get(k) ?? "");
const actor = (me: Me): Actor => ({ tenantId: me.tenantId, id: me.id, name: me.name, admin: isSchoolAdmin(me) });
const to = (path: string, params: Record<string, string>, hash = ""): never => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
  revalidatePath(path);
  redirect(`${path}${q.size ? `?${q}` : ""}${hash}`);
};

async function admin(): Promise<Me | null> {
  const me = await readMe();
  return me && isSchoolAdmin(me) ? me : null;
}

/** The grace days and automatic closing. What was already due closes under the old choice first. */
export async function saveClosingSettings(f: FormData) {
  const me = await admin();
  if (!me) return;
  await settle(me.tenantId);
  const value = { graceDays: text(f, "graceDays"), auto: f.get("auto") === "on" };
  const r = await saveClosing({ tenantId: me.tenantId, userId: me.id }, value, Number(text(f, "baseVersion")));
  if (r.ok) await audit(actorOf(me), "settings.closing", { type: "setting", id: "closing" }, { version: r.setting.version });
  to("/school/periods", r.ok ? { saved: "closing" } : { closing: "stale" }, "#closing");
}

export async function closeNow(f: FormData) {
  const me = await admin();
  const id = text(f, "periodId");
  if (!me || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const r = await closePeriod(actor(me), id);
  revalidatePath("/school/periods");
  to(`/school/periods/${id}`, r.ok || r.reason === "already" ? {} : { error: "missing" });
}

/** A class's finals page, or its gradebook when the form was there. */
const back = (f: FormData, courseId: string) => (text(f, "from") === "gradebook" ? `/courses/${courseId}/gradebook` : `/courses/${courseId}/finals`);

export async function openAgain(f: FormData) {
  const courseId = text(f, "courseId"), period = text(f, "periodId");
  const access = await finalsAccess(courseId);
  if (!access?.admin) return;
  const r = await reopenClass(actor(access.me), access.course.id, period, { days: text(f, "days"), reason: text(f, "reason"), useCurrent: f.get("useCurrent") === "on" });
  to(back(f, access.course.id), { period, error: r.ok ? "" : r.reason, at: r.ok ? "" : "open" }, r.ok ? "" : "#open");
}

/** The class's teacher may close it early too. */
export async function closeItAgain(f: FormData) {
  const courseId = text(f, "courseId"), period = text(f, "periodId");
  const access = await finalsAccess(courseId);
  if (!access) return;
  await closeAgain(actor(access.me), access.course.id, period);
  to(back(f, access.course.id), { period });
}

export async function saveFinal(f: FormData) {
  const courseId = text(f, "courseId"), period = text(f, "periodId"), id = text(f, "studentId");
  const access = await finalsAccess(courseId);
  if (!access?.admin) return;
  const { students } = await studentsOf(access);
  const r = await changeFinal(actor(access.me), access.course.id, period, { id, name: students.find((s) => s.id === id)?.name },
    { percent: text(f, "percent"), reason: text(f, "reason") }, new Set(students.map((s) => s.id)));
  to(`/courses/${access.course.id}/finals`, { period, error: r.ok ? "" : r.reason, at: r.ok ? "" : id }, `#s-${encodeURIComponent(id)}`);
}

export async function askToOpen(f: FormData) {
  const courseId = text(f, "courseId"), period = text(f, "periodId");
  const access = await finalsAccess(courseId);
  if (!access?.teacher) return;
  const r = await askReopen(actor(access.me), access.course.id, period, text(f, "reason"));
  to(`/courses/${access.course.id}/gradebook`, { period, error: r.ok ? "" : r.reason });
}

export async function takeBack(f: FormData) {
  const access = await finalsAccess(text(f, "courseId"));
  if (!access?.teacher) return;
  await withdrawRequest(actor(access.me), text(f, "requestId"));
  to(`/courses/${access.course.id}/gradebook`, { period: text(f, "periodId") });
}

export async function answer(f: FormData) {
  const me = await admin();
  if (!me) return;
  const yes = text(f, "op") === "yes";
  const r = await answerRequest(actor(me), text(f, "requestId"), yes ? { approve: true, days: text(f, "days") } : { approve: false, note: text(f, "note") });
  to("/school/periods", r.ok ? {} : { closing: r.reason }, "#requests");
}
