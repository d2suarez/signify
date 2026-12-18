import { choosePlan, type PlanPreview, type Who } from "./class-grading";

/**
 * Putting classes on a plan, one or many: the same request from a teacher
 * (their own class, /api/courses/[id]/grading) and from the school (any of
 * its classes, /api/school/grading/classes). Each class that has nothing to
 * ask is done; the others come back as previews to confirm.
 */

export type PlanAnswer = { classes: (PlanPreview & { applied: boolean })[]; refused: { courseId: string; reason: string }[] };
export const MAX_CLASSES = 200;

export async function putOnPlan(who: Who, list: { courseId: string; picks: unknown }[], plan: string, confirm: boolean): Promise<PlanAnswer> {
  const out: PlanAnswer = { classes: [], refused: [] };
  for (const { courseId, picks } of list.slice(0, MAX_CLASSES)) {
    const r = await choosePlan(who, courseId, plan, picks, confirm);
    if (r.ok) out.classes.push({ ...r.preview, applied: r.applied });
    else out.refused.push({ courseId, reason: r.reason });
  }
  return out;
}
