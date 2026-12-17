import type { Assignment } from "./assignments";
import { gradesFor } from "./grades";
import { inPeriod } from "./grade-math";
import { listCloses, listPeriods, openNow } from "./period-lock";
import { attemptsOf, syncGrade } from "./quiz-store";

/**
 * A quiz handed in while its grading period was closed is kept, but its
 * grade can't be written (period-lock.ts). Once the class is open again the
 * teacher's gradebook asks here, and those attempts are graded as a hand-in
 * would have been. Only attempts handed in after the period closed, and only
 * where the grade is older than the attempt, so nothing else is touched.
 */
export async function catchUpQuizzes(
  ctx: { tenantId: string; userId: string }, courseId: string, assignments: Assignment[], students: Set<string>,
): Promise<{ assignment: Assignment; studentId: string }[]> {
  const open = new Set((await openNow(ctx.tenantId, courseId)).flatMap((r) => r.periodIds));
  if (!open.size) return [];
  const closes = await listCloses(ctx.tenantId);
  const periods = (await listPeriods(ctx.tenantId)).filter((p) => open.has(p.id) && closes.has(p.id));
  const done: { assignment: Assignment; studentId: string }[] = [];
  for (const a of assignments) {
    if (a.kind !== "quiz" || !a.dueOn) continue;
    const since = periods.filter((p) => inPeriod(a, p)).map((p) => closes.get(p.id)!.at).sort()[0];
    if (!since) continue;
    const late = new Map<string, string>();
    for (const x of await attemptsOf(ctx, a.id)) {
      if (x.submittedAt && x.submittedAt > since && x.submittedAt > (late.get(x.studentId) ?? "")) late.set(x.studentId, x.submittedAt);
    }
    if (!late.size) continue;
    const grades = new Map((await gradesFor(ctx, a.id)).map((g) => [g.studentId, g]));
    for (const [studentId, at] of late) {
      const g = grades.get(studentId);
      if (g && new Date(g.gradedAt).getTime() >= new Date(at).getTime()) continue;
      if (await syncGrade(ctx, a, studentId, students)) done.push({ assignment: a, studentId });
    }
  }
  return done;
}
