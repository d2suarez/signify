/**
 * The school admin's at-a-glance strip on home (redesign Phase 4l, canvas
 * NewAdminHome): attendance taken today, classes live now, teachers with a
 * plan this week. Pure, so tests can check it.
 */
export type Glance = { attendance: { taken: number; of: number }; live: number; plans: { done: number; of: number } };

export function adminGlance(
  day: { taken: boolean }[], liveCourseIds: string[], weeks: { empty: boolean }[],
): Glance {
  return {
    attendance: { taken: day.filter((c) => c.taken).length, of: day.length },
    live: new Set(liveCourseIds).size,
    plans: { done: weeks.filter((w) => !w.empty).length, of: weeks.length },
  };
}
