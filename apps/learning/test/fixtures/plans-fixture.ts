/**
 * Three classes graded the three ways (points, weighted, standards), in a
 * school with its own late rules, with a closed first quarter. Uses only
 * functions that existed before grading plans, so the same file ran on the
 * code before them (commit 6cd6653) to freeze the grades expected in
 * grading-plans.test.ts.
 */
import { myCourses } from "../../src/lib/courses";
import { createAssignment, saveAssignment, type Assignment } from "../../src/lib/assignments";
import { addCategory, savePeriod, setGrade, setWeighted, type Period } from "../../src/lib/grades";
import { buildGradebook, type Student } from "../../src/lib/gradebook";
import { addStandard, setGradingMode } from "../../src/lib/standards";
import { saveLate, setCoursePolicy } from "../../src/lib/school-grading";
import { closePeriod } from "../../src/lib/closing";

export const STUDENTS: Student[] = ["ana", "ben", "cara"].map((id) => ({ id, name: id, sortKey: id, factsName: id }));
const ROSTER = new Set(STUDENTS.map((s) => s.id));

export async function plansFixture(tenantId: string) {
  const T = { tenantId, userId: "teacher-1" };
  const period = async (name: string, startsOn: string, endsOn: string): Promise<Period> => {
    const r = await savePeriod(tenantId, null, { name, startsOn, endsOn });
    if (!r.ok) throw new Error("period");
    return r.period;
  };
  const q1 = await period("Quarter 1", "2026-08-17", "2026-10-16"), q2 = await period("Quarter 2", "2026-10-19", "2027-01-15");
  const [points, weighted, standards] = [...await myCourses(tenantId, ["Points", "Weighted", "Standards"].map((name) =>
    ({ id: `${tenantId}-${name}`, name, role: "teacher", grade_levels: name === "Points" ? ["7"] : ["10"] })), "teacher-1")]
    .sort((a, b) => ["Points", "Weighted", "Standards"].indexOf(a.name) - ["Points", "Weighted", "Standards"].indexOf(b.name));
  await saveLate(T, { teachers: "yes", rules: [{ id: "r1", name: "Homework", kind: "perDay", percent: 10, max: 50, categories: ["Homework"] }, { id: "r2", kind: "flat", percent: 5 }] }, 0);

  const work = async (courseId: string, title: string, extra: Record<string, unknown>): Promise<Assignment> => {
    const a = await createAssignment(T, courseId, { title, kind: "offline" });
    const r = await saveAssignment(T, a.id, { baseVersion: a.version, published: true, gradesReleased: true, points: 20, ...extra });
    if (!r.ok) throw new Error("save");
    return r.assignment;
  };
  const score = async (a: Assignment, list: Record<string, unknown>[]) => {
    for (const [i, g] of list.entries()) if (!(await setGrade(T, a, STUDENTS[i].id, ROSTER, g)).ok) throw new Error("grade");
  };
  const on = (d: string) => ({ dueOn: d, dueAt: `${d}T20:00:00.000Z` });
  const Q1 = on("2026-09-14"), Q2 = on("2026-11-10");

  // Points, with its own late policy and one category that only groups work.
  const pl = await addCategory(T, points.id, "Labs", 0, 1);
  await setCoursePolicy(T, points.id, { kind: "flat", percent: 20 });
  await score(await work(points.id, "P1", Q1), [{ score: 18 }, { score: 12, flag: "late" }, { flag: "missing" }]);
  await score(await work(points.id, "P2", { ...Q2, categoryId: pl.id }), [{ score: 15 }, { score: 20, flag: "late" }, { score: 7 }]);
  await score(await work(points.id, "P3", { ...Q2, categoryId: pl.id, points: 50 }), [{ score: 41.5 }, { flag: "exempt" }, { score: 49 }]);
  await score(await work(points.id, "P4", Q2), [{ score: 19 }, { score: 11 }, {}]);

  // Weighted, not adding up to 100, with a drop and work in no category.
  await setWeighted(T, weighted.id, true);
  const hw = await addCategory(T, weighted.id, "Homework", 25, 1), quiz = await addCategory(T, weighted.id, "quizzes", 25), essay = await addCategory(T, weighted.id, "Essays", 60);
  await score(await work(weighted.id, "W1", { ...Q1, categoryId: hw.id }), [{ score: 10 }, { score: 20 }, { score: 16, flag: "late" }]);
  await score(await work(weighted.id, "W2", { ...Q1, categoryId: essay.id }), [{ score: 17 }, { score: 13 }, { score: 20 }]);
  await score(await work(weighted.id, "W3", { ...Q2, categoryId: hw.id }), [{ score: 14 }, { score: 18, flag: "late" }, { flag: "missing" }]);
  await score(await work(weighted.id, "W4", { ...Q2, categoryId: hw.id }), [{ score: 19 }, { score: 6 }, { score: 12 }]);
  await score(await work(weighted.id, "W5", { ...Q2, categoryId: quiz.id }), [{ score: 16 }, { score: 15 }, { score: 18 }]);
  await score(await work(weighted.id, "W6", { ...Q2, categoryId: essay.id }), [{ score: 12 }, { score: 19 }, { score: 15, flag: "late" }]);
  await score(await work(weighted.id, "W7", Q2), [{ score: 1 }, { score: 1 }, { score: 1 }]);

  // Standards.
  await setGradingMode(T, standards.id, "standards");
  const s1 = (await addStandard(T, standards.id, "S1", "One"))!, s2 = (await addStandard(T, standards.id, "S2", "Two"))!;
  const lv = (a: number, b?: number) => ({ levels: { [s1.id]: a, ...(b ? { [s2.id]: b } : {}) } });
  await score(await work(standards.id, "S-a", { ...Q1, standards: [s1.id, s2.id] }), [lv(3, 2), lv(4, 4), lv(1, 2)]);
  await score(await work(standards.id, "S-b", { ...Q2, standards: [s1.id] }), [lv(4), lv(3), { flag: "missing" }]);
  await score(await work(standards.id, "S-c", { ...Q2, standards: [s1.id, s2.id] }), [lv(4, 4), lv(3, 1), lv(2, 1)]);

  await closePeriod({ tenantId, id: "admin-1", name: "Pat Admin", admin: true }, q1.id, "2026-12-01");
  return { T, q1, q2, points, weighted, standards, hw, quiz, essay, labs: pl, work, score };
}

/** Every grade in the school as text: percent to 6 places, letter, GPA and what was dropped, per class, view and student. */
export async function gradesText(f: { T: { tenantId: string; userId: string }; q1: Period; q2: Period } & Record<"points" | "weighted" | "standards", { id: string; name: string }>): Promise<string> {
  const lines: string[] = [];
  for (const c of [f.points, f.weighted, f.standards]) {
    for (const p of [f.q1, f.q2, null]) {
      for (const released of [false, true]) {
        const gb = await buildGradebook(f.T, c.id, STUDENTS, p, { releasedOnly: released });
        lines.push(`${c.name} ${p?.name ?? "Year"}${released ? " (student)" : ""}: ${gb.rows.map((r) =>
          `${r.student.id} ${r.grade.percent === null ? "-" : r.grade.percent.toFixed(6)} ${r.letter} ${r.gpa} d${r.grade.dropped.length}`).join(" | ")}`);
      }
    }
  }
  return lines.join("\n");
}
