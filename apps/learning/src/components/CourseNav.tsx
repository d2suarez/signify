import Link from "next/link";
import TabsKeep from "./TabsKeep";
import { courseTabs, type CourseTab, type TabWords } from "@/lib/class-tree";

export type { CourseTab };

/**
 * The tabs for one class, in the class header (ClassHeader.tsx).
 * Always the same tabs in the same order and size on every page inside the
 * class (Desmond, 2026-11-23: "the tabs move and resize. They need to be
 * fixed"): one row that never wraps; on a narrow screen it scrolls sideways
 * and keeps where it was scrolled from page to page.
 */
export function CourseNav({ courseId, current, d, club, student = false }: {
  courseId: string; current: CourseTab | null; d: TabWords; club?: boolean; student?: boolean;
}) {
  return (
    <nav className="tabs class-tabs" aria-label={d.courseSections} id="class-tabs">
      {courseTabs(courseId, d, { student, club: !!club }).map((t) => (
        <Link key={t.key} href={t.href} aria-current={current === t.key ? "page" : undefined}>{t.label}</Link>
      ))}
      <TabsKeep id="class-tabs" />
    </nav>
  );
}
