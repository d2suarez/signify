import type { TeacherTask } from "./tasks";

type GradeTask = Extract<TeacherTask, { kind: "grade" }>;
export type GradingGroup = { courseId: string; courseName: string; count: number; tasks: GradeTask[] };

/**
 * The grading queue (redesign Phase 4e) grouped by class: the class with
 * the most waiting first, and inside a class the oldest due date first
 * (no due date last). Pure, so tests can check it.
 */
export function gradingGroups(tasks: TeacherTask[]): { total: number; groups: GradingGroup[] } {
  const by = new Map<string, GradingGroup>();
  for (const t of tasks) {
    if (t.kind !== "grade") continue;
    const g = by.get(t.courseId) ?? { courseId: t.courseId, courseName: t.courseName, count: 0, tasks: [] };
    g.count += t.count;
    g.tasks.push(t);
    by.set(t.courseId, g);
  }
  const groups = [...by.values()];
  for (const g of groups) g.tasks.sort((a, b) => (a.dueAt || "9999").localeCompare(b.dueAt || "9999"));
  groups.sort((a, b) => b.count - a.count || a.courseName.localeCompare(b.courseName));
  return { total: groups.reduce((n, g) => n + g.count, 0), groups };
}
