import Link from "next/link";
import { gpaText } from "@/lib/grade-scale";
import { finalScore, type Penalty } from "@/lib/late-policy";
import type { ReactNode } from "react";
import { listUnits, subtreeIds } from "@/lib/units";
import { listAssignments, courseSubmissions, isLate, isOverdue, type Assignment } from "@/lib/assignments";
import { listAnnouncements } from "@/lib/announcements";
import { buildGradebook, standardsView } from "@/lib/gradebook";
import { liveLessonId } from "@/lib/live-ticket";
import { dict, type Dict, type Lang } from "@/lib/i18n";
import type { Course } from "@/lib/courses";
import { When } from "./When";
import { StandardsList } from "./Work";
import { Announcements } from "./Announcements";
import { listResources } from "@/lib/resources";
import { myGroups } from "@/lib/group-sets";
import { shownLessons, itemPlaces } from "@/lib/organize";
import { materialKind } from "@/lib/material-kind";
import { countText, doneText, dueSoon } from "@/lib/class-tree";
import { FolderNode } from "./FolderTree";
import FolderTreeKeep from "./FolderTreeKeep";

type Ctx = { tenantId: string; userId: string };

/**
 * A course as one student sees it: their course grade (released grades only,
 * with the school's scale and late penalties), announcements, and the
 * published work with each one's status.
 *
 * `person` is whose view it is. On the student's own page that is the
 * signed-in student; in a preview (`previewBase`) it is a mock student, and
 * the page only reads: no live join, no calendar, assignment links stay
 * inside the preview.
 */
export async function StudentCourse({ course, c, person, L, previewBase, updates }: {
  course: Course; c: Ctx; person: { id: string; name: string }; L: Lang; previewBase?: string;
  /** The student's own page: the class's Updates (read, post, comment). A preview shows the teachers' posts only, read-only. */
  updates?: React.ReactNode;
}) {
  const d = dict(L);
  const previewing = !!previewBase;
  const live = previewing ? null : liveLessonId(course.id);
  const [units, assignments, subs, announcements, lessons, places] = await Promise.all([
    listUnits(c, course.id),
    listAssignments(c, course.id, { publishedOnly: true }),
    courseSubmissions(c, course.id, person.id),
    listAnnouncements(c, course.id),
    shownLessons(c, course.id),
    itemPlaces(c, course.id),
  ]);
  const self = { id: person.id, name: person.name, sortKey: "", factsName: person.name };
  const gb = await buildGradebook(c, course.id, [self], null, { releasedOnly: true });
  // Class resources the teacher chose to show (never in a preview: that page isn't one of the preview's).
  // Shown materials (migration 027): in their folders here, or "Not in a folder".
  const visibleResources = await listResources({ ...c, role: "student" }, course.id);
  const myGroupCount = previewing ? 0 : (await myGroups(c, course.id, person.id)).length;
  const row = gb.rows[0];
  const sv = standardsView(gb, row);
  const subBy = new Map(subs.map((s) => [s.assignmentId, s]));
  const href = (a: Assignment) => previewing ? `${previewBase}/assignments/${a.id}` : `/assignments/${a.id}`;

  type Shown = { kind: "assignment"; a: Assignment; pos: number | null; day: string }
    | { kind: "lesson"; id: string; title: string; pos: number | null; day: string }
    | { kind: "material"; id: string; title: string; pos: number | null; day: string; what: string };
  const groups = [...units.map((u) => ({ title: u.title, id: u.id, parentId: u.parentId, depth: u.depth, items: [] as Shown[] })), { title: d.noUnit, id: "", parentId: null as string | null, depth: 0, items: [] as Shown[] }];
  const groupOf = (unitId: string | null) => groups.find((g) => g.id && g.id === unitId) || groups[groups.length - 1];
  for (const a of assignments) groupOf(a.unitId).items.push({ kind: "assignment", a, pos: places.get(`assignment:${a.id}`)?.position ?? null, day: a.dueOn || "9999" });
  // Lessons the teacher shows students (organize.ts), read at /lessons/<id>.
  for (const l of lessons) groupOf(l.unitId).items.push({ kind: "lesson", id: l.id, title: l.title, pos: l.position, day: "9999" });
  for (const r of visibleResources) {
    // A shown material with no folder is "Not in a folder" (no Resources page since 2026-11-23).
    if (!r.block) continue;
    groupOf(r.unitId).items.push({ kind: "material", id: r.id, title: r.title, pos: places.get(`resource:${r.id}`)?.position ?? null, day: "9999", what: materialKind(r.block, d) });
  }
  for (const g of groups) g.items.sort((x, y) => (x.pos !== null || y.pos !== null) ? (x.pos === null ? 1 : y.pos === null ? -1 : x.pos - y.pos) : x.day.localeCompare(y.day));

  // Folders inside folders: shown only when something in them (at any depth) is shown.
  const hasWork = (id: string): boolean => {
    if (!id) return groups[groups.length - 1].items.length > 0;
    const inside = subtreeIds(units, id);
    return groups.some((g) => g.id && inside.has(g.id) && g.items.length > 0);
  };
  // Done = handed in, graded or exempt (offline work: graded or exempt).
  const isDone = (a: Assignment) => {
    const cell = row.cells[a.id];
    return !!(cell && (cell.score !== null || cell.leveled || cell.flag === "exempt")) || (a.kind !== "offline" && !!subBy.get(a.id)?.submittedAt);
  };
  const statusOf = (a: Assignment) => {
    const s = subBy.get(a.id) || null;
    const cell = row.cells[a.id];
    return <StudentStatus a={a} handedIn={!!s?.submittedAt} started={!!s} late={isLate(a, s) || cell?.flag === "late"}
      overdue={isOverdue(a, s)} cell={cell} dropped={row.grade.dropped.includes(a.id)} d={d} />;
  };
  const counts = { item: d.ctItem, items: d.ctItems, folder: d.ctFolder, folders: d.ctFolders, empty: d.ctEmpty };
  const doneWords = { of: d.ctDoneOf, allDone: d.ctAllDone };
  // A folder's summary: "2 of 4 done" for the work in it and inside it, else what it holds.
  const summaryOf = (g: (typeof groups)[number]) => {
    const inside = g.id ? subtreeIds(units, g.id) : null;
    const work = groups.filter((x) => (inside ? !!x.id && inside.has(x.id) : !x.id)).flatMap((x) => x.items).filter((it) => it.kind === "assignment");
    const done = doneText(work.map((it) => isDone((it as { a: Assignment }).a)), doneWords);
    const shownFolders = g.id ? groups.filter((x) => x.id && x.parentId === g.id && hasWork(x.id)).length : 0;
    return done ?? countText({ items: g.items.length, folders: shownFolders }, counts);
  };

  // One indented tree, collapsed by default (redesign Phase 3, canvas NewStudentClass).
  const folder = (g: (typeof groups)[number]): ReactNode => (
    <FolderNode key={g.id || "loose"} id={g.id || "loose"} title={g.title} count={summaryOf(g)}>
      {g.items.length > 0 && (
        <ul className="list">
          {g.items.map((it) => {
            if (it.kind === "material") {
              const href = previewing ? null : `/courses/${course.id}/materials/${it.id}`;
              return (
                <li key={it.id}>
                  <span className="shape s-circle" aria-hidden="true" />
                  <div className="grow">
                    <h3>{href ? <Link href={href} style={{ color: "inherit" }}>{it.title}</Link> : it.title}</h3>
                    <span className="muted" style={{ fontSize: 13 }}>{it.what}</span>
                  </div>
                  {href && <Link className="btn btn-sm" href={href}>{d.readerOpen}</Link>}
                </li>
              );
            }
            if (it.kind === "lesson") {
              return (
                <li key={it.id}>
                  <span className="shape s-arch" aria-hidden="true" />
                  <div className="grow">
                    <h3>{previewing ? it.title : <Link href={`/lessons/${it.id}`} style={{ color: "inherit" }}>{it.title}</Link>}</h3>
                    <span className="muted" style={{ fontSize: 13 }}>{d.pcKindLesson}</span>
                  </div>
                  {!previewing && <Link className="btn btn-sm" href={`/lessons/${it.id}`}>{d.readerOpen}</Link>}
                </li>
              );
            }
            const a = it.a;
            return (
              <li key={a.id}>
                <span className="shape s-tri" aria-hidden="true" />
                <div className="grow">
                  <h3><Link href={href(a)} style={{ color: "inherit" }}>{a.title}</Link></h3>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {a.dueAt ? <>{d.due} <When iso={a.dueAt} lang={L} /></> : d.noDue}
                  </span>
                </div>
                {statusOf(a)}
              </li>
            );
          })}
        </ul>
      )}
      {groups.filter((x) => x.id && x.parentId === g.id && g.id && hasWork(x.id)).map((x) => folder(x))}
    </FolderNode>
  );
  const due = dueSoon(assignments.map((a) => ({ id: a.id, dueAt: a.dueAt, done: isDone(a), a })), new Date());
  const tops = groups.filter((g) => g.depth === 0 && hasWork(g.id));

  return (
    <>
      {/* The class header (ClassHeader.tsx) names the class on its own page; a preview still has its own title. */}
      {previewing && (
        <div>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>{course.subject}</p>
          <h1 style={{ fontSize: 34 }}>{course.name}</h1>
        </div>
      )}
      {!previewing && (live || myGroupCount > 0) && (
        <div className="row">
          {live && <Link className="btn btn-primary" href={`/courses/${course.id}/live`}><span className="live-dot" />{d.joinLive}</Link>}
          {myGroupCount > 0 && <Link className="btn" href={`/courses/${course.id}/groups`}>{d.grpYourGroups} ({myGroupCount})</Link>}
        </div>
      )}
      <div className="class-cols">
        <div className="class-main stack">
          {due.length > 0 && (
            <section aria-labelledby="due-title" className="stack" style={{ gap: 10 }}>
              <h2 id="due-title" className="label">{d.ctDueHere}</h2>
              <div className="due-cards">
                {due.map(({ a }) => (
                  <Link key={a.id} href={href(a)} className="card due-card">
                    <span className="due-card-when"><span className="shape s-tri" aria-hidden="true" style={{ marginRight: 6, verticalAlign: "-1px" }} />{d.due} <When iso={a.dueAt!} lang={L} /></span>
                    <b>{a.title}</b>
                    <span className="due-card-foot"><span>{a.points} {d.pts}</span>{statusOf(a)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
          <section aria-labelledby="all-title" className="stack" style={{ gap: 10 }}>
            <div className="work-head">
              <h2 id="all-title" className="label">{d.ctEverything}</h2>
              <span className="spacer" />
              {tops.length > 1 && <FolderTreeKeep treeId="folder-tree" courseId={course.id} w={{ openAll: d.ctOpenAll, closeAll: d.ctCloseAll }} />}
            </div>
            <div className="card folder-tree" id="folder-tree">
              {assignments.length === 0 && lessons.length === 0 && <p className="empty">{d.noAssignmentsStudent}</p>}
              {tops.map((g) => folder(g))}
            </div>
          </section>
        </div>
        <div className="class-side stack">
          <div className="card grade-badge">
            <span className="label">{d.courseGrade}</span>
            {row.whole === null ? <span className="muted">{d.noGradeYet}</span> : <b>{row.whole}% · {row.letter}{row.gpa === null ? "" : ` · ${d.gpaShort.replace("{n}", gpaText(row.gpa))}`}</b>}
          </div>
          {sv && (
            <div className="card">
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>{d.convertedNote}</p>
              <StandardsList view={sv} d={d} id="my-standards" />
            </div>
          )}
          {updates}
          {!updates && announcements.length > 0 && (
            <section className="card" aria-labelledby="ann-title">
              <h2 id="ann-title" className="label" style={{ marginBottom: 6 }}>{d.announcements}</h2>
              <Announcements list={announcements} L={L} d={d} courseId={course.id} />
            </section>
          )}
        </div>
      </div>
    </>
  );
}

export function StudentStatus({ a, handedIn, started, late, overdue, cell, dropped, d }: {
  a: Assignment; handedIn: boolean; started: boolean; late: boolean; overdue: boolean; dropped: boolean;
  cell: { score: number | null; flag: string | null; leveled?: boolean; penalty?: Penalty | null } | undefined; d: Dict;
}) {
  // Only released grades reach here (cell is undefined otherwise).
  if (cell && cell.flag === "exempt") return <span className="chip chip-exempt">{d.exempt}</span>;
  if (cell && cell.score !== null) {
    const p = cell.penalty && cell.penalty.points > 0 ? cell.penalty : null;
    return (
      <span className="chip chip-done">
        {p ? finalScore(cell.score, p) : cell.score} / {a.points}{late ? ` · ${d.late}` : ""}{p ? ` (${cell.score} − ${p.percent}%)` : ""}{dropped ? ` · ${d.droppedGrade}` : ""}
      </span>
    );
  }
  if (cell?.leveled) return <span className="chip chip-done">{d.graded}{late ? ` · ${d.late}` : ""}</span>;
  if (cell && cell.flag === "missing") return <span className="chip chip-missing">{d.missing}{dropped ? ` · ${d.droppedGrade}` : ""}</span>;
  if (a.kind === "offline") return null;
  if (handedIn) return <span className="chip chip-done">{d.handedIn}{late ? ` · ${d.late}` : ""}</span>;
  if (overdue) return <span className="chip chip-missing">{d.overdue}</span>;
  return <span className="chip">{started ? d.workingOn : d.notStarted}</span>;
}
