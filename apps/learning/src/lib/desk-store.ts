/**
 * The grading screen's working state (GradeDesk): which student is open,
 * what is typed for them, and the saves on their way to the server. No
 * React and no network here, so the rules that protect a grade are tested
 * directly (test/desk-store.test.ts):
 *
 * - Moving on never waits for the server. The next student's form is there
 *   before the next key, so a score typed right after Enter can't land in
 *   the box of the student before (it used to: "16 Enter 15" typed quickly
 *   gave the next student 5).
 * - Leaving a student, however it is done, saves what was changed. Nothing
 *   typed is dropped without a word.
 * - Saves go one at a time, in order. One that fails keeps everything that
 *   was typed and says whose it was; opening that student brings it back.
 */

import { parseCell, parseScore, type Flag } from "./grade-math";
import { normalizeOverride, type LateOverride } from "./late-policy";
import type { PartMarks, PartNotes, RubricSelection } from "./rubric";
import type { Grade } from "./grades";

type Levels = Record<string, number>;
export type LateMode = "policy" | "waive" | "percent" | "days";

/** What the store needs of a student; the screen's own fields ride along. */
export type DeskPerson = {
  id: string; name: string; submittedAt: string | null;
  score: number | null; flag: Flag | null; comment: string; rubric: RubricSelection | null; levels: Levels | null;
  lateOverride: LateOverride | null; parts?: PartMarks | null; notes?: PartNotes | null;
  group?: { name: string; ids: string[] } | null; reviewedAt?: string | null;
};

/** The form for one student. `score` is what is typed, so it may be the gradebook's words too: "18 L", "M", "EX". */
export type DeskForm = {
  score: string; flag: Flag | ""; comment: string; sel: RubricSelection | null; marks: PartMarks | null; notes: PartNotes | null;
  levels: Levels | null; lateMode: LateMode; lateAmount: string;
  /** A group assignment: the same grade for the whole group. */
  whole: boolean;
  /** Suggestions copied into the form; the save settles them. */
  used: string[];
};

export type SaveError = "bad-score" | "closed" | "roster" | "failed";
export type SaveJob = {
  studentId: string; ids: string[]; form: DeskForm; score: string; flag: Flag | null; late: LateOverride | null;
  /** The same grade for the student's whole group. */
  group: boolean;
  /** False when only "reviewed" is being marked. */
  grade: boolean; review: boolean;
};
export type SaveAnswer =
  /** `reviewError`: the grade was saved, but marking it reviewed wasn't. */
  | { ok: true; grades: Record<string, Grade | null>; reviewed?: Record<string, string | null>; reviewError?: SaveError }
  | { ok: false; error: SaveError };

/** Where a save goes next: the next one to grade, the next in the list, or nowhere. */
export type After = "todo" | "next" | "stay";
export type Sort = "name" | "low" | "todo";

export type DeskSnapshot<S extends DeskPerson> = {
  students: S[]; id: string; form: DeskForm; sort: Sort;
  error: SaveError | null;
  /** Saves not answered yet, and saves that failed (what was typed is kept). */
  saving: string[]; failed: { id: string; name: string; error: SaveError }[];
  /** The last thing that happened, for the status line. */
  said: { kind: "saved" | "all-graded"; name: string; score: number | null; flag: Flag | null } | null;
  /** Goes up with every save the server took. */
  saves: number;
};

const modeOf = (o: LateOverride | null): LateMode => (!o ? "policy" : "waive" in o ? "waive" : "percent" in o ? "percent" : "days");
const amountOf = (o: LateOverride | null) => (o && "percent" in o ? String(o.percent) : o && "days" in o ? String(o.days) : "");
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function formOf(s: DeskPerson): DeskForm {
  return {
    score: s.score === null ? "" : String(s.score), flag: s.flag || "", comment: s.comment, sel: s.rubric,
    marks: s.parts ?? null, notes: s.notes ?? null, levels: s.levels,
    lateMode: modeOf(s.lateOverride), lateAmount: amountOf(s.lateOverride), whole: true, used: [],
  };
}

export function overrideOf(f: Pick<DeskForm, "lateMode" | "lateAmount">): LateOverride | null {
  return f.lateMode === "policy" ? null : f.lateMode === "waive" ? { waive: true }
    : normalizeOverride(f.lateMode === "percent" ? { percent: f.lateAmount } : { days: f.lateAmount });
}

/** What is typed in the score box: a number, or the gradebook's own words. Null = neither. */
export function readScore(f: Pick<DeskForm, "score" | "flag">, points: number): { score: number | null; flag: Flag | null } | null {
  const n = parseScore(f.score, points);
  if (n !== "bad") return { score: n, flag: f.flag || null };
  const cell = parseCell(f.score);
  if (!cell || !cell.flag) return null;
  const score = parseScore(cell.score, points);
  return score === "bad" ? null : { score, flag: cell.flag };
}

type Kind = { paper: boolean; review: boolean };

/** Handed in (or done on paper) and not graded yet. With a parts rubric: not marked reviewed yet. */
export function toGrade(s: DeskPerson, o: Kind): boolean {
  if (!o.paper && !s.submittedAt) return false;
  if (o.review) return !s.reviewedAt && s.flag !== "exempt";
  return s.score === null && !s.flag && !(s.levels && Object.keys(s.levels).length);
}

export function sorted<S extends DeskPerson>(students: S[], sort: Sort, review: boolean): S[] {
  const at = new Map(students.map((x, k) => [x.id, k]));
  const list = [...students];
  if (sort === "low") return list.sort((a, b) => (a.score ?? Infinity) - (b.score ?? Infinity) || at.get(a.id)! - at.get(b.id)!);
  if (sort === "todo") {
    const done = (x: S) => (review ? !!x.reviewedAt : x.score !== null || !!x.flag);
    return list.sort((a, b) => Number(done(a)) - Number(done(b)) || at.get(a.id)! - at.get(b.id)!);
  }
  return list;
}

/** The next one to grade after `from` in the list as shown, going round to the top; undefined when there is none. */
export function nextToGrade<S extends DeskPerson>(view: S[], from: string, skip: Set<string>, o: Kind): string | undefined {
  const i = view.findIndex((x) => x.id === from);
  return [...view.slice(i + 1), ...view.slice(0, i + 1)].find((x) => !skip.has(x.id) && toGrade(x, o))?.id;
}

export type DeskOptions = Kind & {
  points: number; closed: boolean;
  send: (job: SaveJob) => Promise<SaveAnswer>;
  after?: After;
};

export class DeskStore<S extends DeskPerson> {
  private snap: DeskSnapshot<S>;
  private listeners = new Set<() => void>();
  private queue: SaveJob[] = [];
  private running: Promise<void> | null = null;
  /** Each student as the server last had them, to go back to when a save fails. */
  private server: Map<string, S>;
  private kept = new Map<string, { form: DeskForm; error: SaveError }>();
  after: After;

  constructor(students: S[], startWith: string | undefined, private o: DeskOptions) {
    this.after = o.after ?? "todo";
    this.server = new Map(students.map((s) => [s.id, s]));
    const first = students.find((s) => s.id === startWith) ?? (o.closed ? undefined : students.find((s) => toGrade(s, o))) ?? students[0];
    this.snap = { students, id: first.id, form: formOf(first), sort: "name", error: null, saving: [], failed: [], said: null, saves: 0 };
  }

  get = (): DeskSnapshot<S> => this.snap;
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  private put(patch: Partial<DeskSnapshot<S>>) { this.snap = { ...this.snap, ...patch }; for (const f of [...this.listeners]) f(); }

  current(): S { return this.snap.students.find((s) => s.id === this.snap.id)!; }
  view(): S[] { return sorted(this.snap.students, this.snap.sort, this.o.review); }
  setSort(sort: Sort) { this.put({ sort }); }
  edit(patch: Partial<DeskForm>) { this.put({ form: { ...this.snap.form, ...patch } }); }
  /** Something the server already has (a quiz question scored, "reviewed" taken off). */
  patchStudents(f: (s: S) => S) {
    this.server = new Map([...this.server].map(([id, s]) => [id, f(s)]));
    this.put({ students: this.snap.students.map(f), saves: this.snap.saves + 1 });
  }

  dirty(): boolean {
    if (this.o.closed) return false;
    const s = this.current(), f = this.snap.form;
    const read = readScore(f, this.o.points);
    return !read || read.score !== s.score || read.flag !== s.flag || f.comment.trim() !== s.comment
      || !same(overrideOf(f), s.lateOverride) || !same(f.sel, s.rubric) || !same(f.marks, s.parts) || !same(f.notes, s.notes) || !same(f.levels, s.levels);
  }
  /** Anything that would be lost by closing the page now. */
  unsaved(): boolean { return this.snap.saving.length > 0 || this.snap.failed.length > 0 || this.dirty(); }
  /** Going to another page: what was changed is saved first, and this waits for the answers. False when something is still not saved. */
  async leave(): Promise<boolean> {
    this.commit(false);
    await this.settled();
    return !this.unsaved();
  }

  /** Who this save is for: the group, or this student alone. */
  private reach(): string[] {
    const s = this.current();
    return s.group && this.snap.form.whole ? s.group.ids.filter((id) => this.snap.students.some((x) => x.id === id)) : [s.id];
  }

  /** Puts the open student's changes in the queue. False when the score can't be read: nothing moves, nothing is lost. */
  private commit(review: boolean): boolean {
    const dirty = this.dirty();
    if (!dirty && !review) return true;
    const s = this.current(), form = this.snap.form, read = readScore(form, this.o.points);
    if (!read) { this.put({ error: "bad-score" }); return false; }
    const ids = this.reach(), late = overrideOf(form);
    const job: SaveJob = { studentId: s.id, ids, group: !!s.group && form.whole, form, score: read.score === null ? "" : String(read.score), flag: read.flag, late, grade: dirty, review };
    // Shown at once; the server's answer replaces it.
    const now = new Date().toISOString();
    const students = this.snap.students.map((x) => (!ids.includes(x.id) ? x : {
      ...x,
      ...(dirty ? { score: read.score, flag: read.flag, comment: form.comment.trim(), rubric: form.sel, levels: form.levels, lateOverride: late, parts: form.marks, notes: form.notes } : {}),
      ...(review ? { reviewedAt: now } : {}),
    }));
    this.queue.push(job);
    this.put({ students, error: null, saving: this.waiting() });
    this.running ??= this.run();
    return true;
  }

  private waiting() { return [...new Set(this.queue.map((j) => j.studentId))]; }

  private async run() {
    while (this.queue.length) {
      const job = this.queue[0];
      const out = await this.o.send(job).catch((): SaveAnswer => ({ ok: false, error: "failed" }));
      this.queue.shift();
      if (out.ok) this.took(job, out); else this.refused(job, out.error);
    }
    this.running = null;
  }
  /** Waits until every save so far has been answered. */
  async settled() { while (this.running) await this.running; }

  private took(job: SaveJob, out: Extract<SaveAnswer, { ok: true }>) {
    for (const id of new Set([...Object.keys(out.grades), ...Object.keys(out.reviewed ?? {})])) {
      const was = this.server.get(id);
      if (!was) continue;
      let next: S = was;
      if (id in out.grades) {
        const g = out.grades[id];
        next = { ...next, score: g ? g.score : null, flag: g ? g.flag : null, comment: g ? g.comment : "", rubric: g ? g.rubric : null,
          levels: g ? g.levels : null, lateOverride: g ? g.lateOverride : null, parts: g ? g.parts : null, notes: g ? job.form.notes : null };
      }
      if (out.reviewed && id in out.reviewed) next = { ...next, reviewedAt: out.reviewed[id] };
      this.server.set(id, next);
    }
    const s = this.server.get(job.studentId)!;
    // The open form shows what was stored, unless it has been changed since or has a save of its own waiting.
    const refresh = job.ids.includes(this.snap.id) && !this.dirty() && !this.queue.some((j) => j.ids.includes(this.snap.id));
    this.put({
      students: this.settledStudents(), saving: this.waiting(), saves: this.snap.saves + 1,
      said: { kind: "saved", name: s.name, score: s.score, flag: s.flag },
    });
    if (refresh) this.put({ form: { ...formOf(this.current()), whole: this.snap.form.whole } });
    if (out.reviewError) this.refused({ ...job, form: formOf(this.server.get(job.studentId)!) }, out.reviewError);
  }

  private refused(job: SaveJob, error: SaveError) {
    // A newer save of the same student carries the whole form, so it answers for this one. "Reviewed" alone doesn't:
    // work whose grade wasn't saved must not be marked reviewed.
    if (job.grade) this.queue = this.queue.filter((j) => j.studentId !== job.studentId || j.grade);
    const later = this.queue.some((j) => j.studentId === job.studentId);
    const untouched = job.ids.includes(this.snap.id) && !this.dirty();
    this.put({ students: this.settledStudents(), saving: this.waiting() });
    if (later) return;
    // Another member of the group is open: their form goes back to what the server has.
    if (untouched && this.snap.id !== job.studentId) this.put({ form: formOf(this.current()) });
    if (this.snap.id === job.studentId) {
      // Open now: what was typed goes back on screen, unless something newer has been typed over it.
      this.put({ error, form: untouched ? job.form : this.snap.form });
      return;
    }
    this.kept.set(job.studentId, { form: job.form, error });
    const name = this.snap.students.find((s) => s.id === job.studentId)?.name ?? "";
    this.put({ failed: [...this.snap.failed.filter((f) => f.id !== job.studentId), { id: job.studentId, name, error }] });
  }

  /** The students as the server has them, except those whose save is still waiting. */
  private settledStudents(): S[] {
    const held = new Set(this.queue.flatMap((j) => j.ids));
    return this.snap.students.map((s) => (held.has(s.id) ? s : this.server.get(s.id) ?? s));
  }

  private open(id: string) {
    const s = this.snap.students.find((x) => x.id === id);
    if (!s) return;
    const kept = this.kept.get(id);
    this.kept.delete(id);
    this.put({ id, form: kept?.form ?? formOf(s), error: kept?.error ?? null, failed: this.snap.failed.filter((f) => f.id !== id) });
  }

  /** Opens another student; what was changed on this one is saved first. False when it can't be. */
  go(id: string | undefined): boolean {
    if (!id || id === this.snap.id || !this.snap.students.some((s) => s.id === id)) return false;
    if (!this.commit(false)) return false;
    this.open(id);
    return true;
  }
  step(by: 1 | -1): boolean {
    const view = this.view();
    return this.go(view[view.findIndex((x) => x.id === this.snap.id) + by]?.id);
  }
  /** The next one to grade, or undefined. */
  todo(): string | undefined { return nextToGrade(this.view(), this.snap.id, new Set(this.reach()), this.o); }
  goTodo(): boolean {
    const id = this.todo();
    if (id) return this.go(id);
    this.put({ said: { kind: "all-graded", name: "", score: null, flag: null } });
    return false;
  }

  /**
   * Saves, then (unless told to stay) opens the next student: by `after`,
   * the next one to grade, else simply the next in the list. Where that is
   * gets decided before the save re-sorts the list. A group's grade moves
   * past the group's other members.
   */
  save(o: { move: boolean; review?: boolean }): boolean {
    const skip = new Set(this.reach());
    const view = this.view(), at = view.findIndex((x) => x.id === this.snap.id);
    const next = view.slice(at + 1).find((x) => !skip.has(x.id))?.id;
    const todo = this.after === "todo" && !this.o.closed ? nextToGrade(view, this.snap.id, skip, this.o) : undefined;
    if (!this.commit(!!o.review)) return false;
    if (!o.move || this.after === "stay") return true;
    const to = todo ?? next;
    if (to) this.open(to);
    if (this.after === "todo" && !todo && !this.o.closed) this.put({ said: { kind: "all-graded", name: "", score: null, flag: null } });
    return true;
  }
}
