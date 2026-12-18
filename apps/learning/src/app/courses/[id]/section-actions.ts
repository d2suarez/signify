"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { courseAccess, ctx, isSchoolAdmin, lang } from "@/lib/access";
import { dict } from "@/lib/i18n";
import { requireMe } from "@/lib/auth";
import {
  moveSection, copyContent, duplicateHere, picksOf, noteTeacher, requestShare, answerShare, renameCatalog, CopyError, type CopyResult, type DuplicateKey,
} from "@/lib/sections";

/** Only a teacher of the class now (live from Signify ID) changes it. */
async function teaching(courseId: unknown) {
  const access = await courseAccess(String(courseId || ""));
  return access && access.course.role === "teacher" ? access : null;
}

export async function moveToCourse(formData: FormData) {
  const access = await teaching(formData.get("courseId"));
  if (!access) return;
  const target = String(formData.get("catalogId") || "");
  await moveSection(ctx(access.me), access.course.id, target === "new" ? "new" : target);
  revalidatePath(`/courses/${access.course.id}`);
  const back = String(formData.get("back") || "");
  if (back.startsWith("/catalog/") || back.startsWith("/courses/")) redirect(back);
}

export type CopyState = { ok: true; result: CopyResult } | { ok: false; error: "nothing" | "forbidden" | "bad" } | null;

export async function copyInto(_prev: CopyState, formData: FormData): Promise<CopyState> {
  const access = await teaching(formData.get("courseId"));
  if (!access) return { ok: false, error: "forbidden" };
  try {
    const result = await copyContent(ctx(access.me), String(formData.get("from") || ""), access.course.id, {
      units: formData.getAll("unit"), lessons: formData.getAll("lesson"), assignments: formData.getAll("assignment"), resources: formData.getAll("resource"),
    });
    revalidatePath(`/courses/${access.course.id}`);
    return { ok: true, result };
  } catch (e) {
    if (e instanceof CopyError) return { ok: false, error: e.message === "nothing" ? "nothing" : e.message === "bad" ? "bad" : "forbidden" };
    throw e;
  }
}

export type Duplicated =
  | { ok: true; made: { title: string; href: string }[]; sent: { name: string; href: string; count: number } | null }
  | { ok: false; error: "nothing" | "failed" };

const openAt = (courseId: string, key: DuplicateKey) => {
  const [kind, id] = key.split(":");
  return kind === "assignment" ? `/assignments/${id}` : kind === "lesson" ? `/lessons/${id}/edit`
    : kind === "folder" ? `/courses/${courseId}#unit-${id}` : `/courses/${courseId}/materials/${id}?edit=1`;
};

/** The Duplicate buttons: items or whole folders of a class, copied in place or into another class the person teaches now. */
export async function duplicateItems(courseId: string, keys: string[], toCourseId: string | null): Promise<Duplicated> {
  const access = await teaching(courseId);
  if (!access || !Array.isArray(keys)) return { ok: false, error: "failed" };
  const c = ctx(access.me);
  try {
    await noteTeacher(c, access.course.id);
    if (!toCourseId || toCourseId === access.course.id) {
      const made = await duplicateHere(c, access.course.id, keys, dict(await lang()).dupWord);
      revalidatePath(`/courses/${access.course.id}`);
      return made.length ? { ok: true, made: made.map((m) => ({ title: m.title, href: openAt(access.course.id, m.key) })), sent: null } : { ok: false, error: "nothing" };
    }
    const to = await teaching(toCourseId);
    if (!to) return { ok: false, error: "failed" };
    const r = await copyContent(c, access.course.id, to.course.id, picksOf(keys));
    revalidatePath(`/courses/${to.course.id}`);
    const count = r.units + r.lessons + r.assignments + r.resources;
    return count ? { ok: true, made: [], sent: { name: to.course.name, href: `/courses/${to.course.id}`, count } } : { ok: false, error: "nothing" };
  } catch (e) {
    if (e instanceof CopyError) return { ok: false, error: e.message === "nothing" ? "nothing" : "failed" };
    throw e;
  }
}

export async function askToShare(formData: FormData) {
  const me = await requireMe();
  const courseId = String(formData.get("courseId") || "");
  const access = courseId ? await teaching(courseId) : null;
  await requestShare({ ...ctx(me), name: me.name }, String(formData.get("source") || ""), {
    forCourseId: access ? access.course.id : null, message: formData.get("message"),
  });
  if (access) redirect(`/courses/${access.course.id}/copy?asked=1`);
  revalidatePath("/catalog");
}

export async function answerRequest(formData: FormData) {
  const me = await requireMe();
  const op = String(formData.get("op") || "");
  if (op !== "approve" && op !== "decline" && op !== "revoke" && op !== "withdraw") return;
  await answerShare({ ...ctx(me), admin: isSchoolAdmin(me) }, String(formData.get("requestId") || ""), op);
  const back = String(formData.get("back") || "/catalog");
  revalidatePath(back.startsWith("/") ? back : "/catalog");
}

export async function renameCourse(formData: FormData) {
  const me = await requireMe();
  const id = String(formData.get("catalogId") || "");
  await renameCatalog({ ...ctx(me), admin: isSchoolAdmin(me) }, id, formData.get("name"));
  revalidatePath(`/catalog/${id}`);
}
