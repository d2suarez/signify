"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { Dict } from "@/lib/i18n";
import { flushSync } from "react-dom";
import { DeskStore, overrideOf, readScore, toGrade, type After, type DeskForm, type SaveAnswer, type SaveError, type SaveJob } from "@/lib/desk-store";
import { deskKey, levelKeys } from "@/lib/desk-keys";
import DeskKeys from "./DeskKeys";
import CommentBank from "./CommentBank";
import WorkNotes, { type WorkNotesHandle } from "./WorkNotes";
import { useWorkNotes, type NoteDraft } from "./useWorkNotes";
import type { WorkComment } from "@/lib/work-comments";
import type { Flag } from "@/lib/grades";
import WritingReplay from "./WritingReplay";
import RubricView from "./RubricView";
import SchoologyScores from "./SchoologyScores";
import QuizReview from "./QuizReview";
import type { Grade } from "@/lib/grades";
import { feedbackFromParts, isParts, partsScore, rubricScore, type PartMarks, type PartNotes, type Rubric, type RubricSelection } from "@/lib/rubric";
import PartsGrader from "./PartsGrader";
import ReviewWork from "./ReviewWork";
import DeskFiles, { type DeskFilesHandle } from "./DeskFiles";
import type { WorkFile } from "@/lib/hand-in-files";
import PartZoom from "./PartZoom";
import { atlasLinksIn } from "@/lib/map-detective";
import IntegrityDrawer from "./IntegrityDrawer";
import type { Concern } from "@/lib/integrity";
import type { Suggestion } from "@/lib/suggestions";
import { levelsFromRubric } from "@/lib/standards-math";
import { finalScore, penaltyFor, ruleText, type Applied, type LateOverride } from "@/lib/late-policy";

type Levels = Record<string, number>;
/** A standards course: the standards this assignment measures and the scale's labels (top level first). */
export type DeskStandards = { list: { id: string; code: string; description: string }[]; labels: string[] };

export type DeskStudent = {
  id: string; name: string;
  body: string | null; submittedAt: string | null; late: boolean;
  score: number | null; flag: Flag | null; comment: string; rubric: RubricSelection | null; levels: Levels | null;
  /** Days late by the hand-in time (null = not late by the clock), and the teacher's change to the penalty. */
  autoDays: number | null; lateOverride: LateOverride | null;
  /** Group work (story 01, F4): the student's group and its members' ids, or null. */
  group?: { name: string; ids: string[] } | null;
  /** A sections-and-parts rubric: part scores and messages, and the teacher's own notes. */
  parts?: PartMarks | null; notes?: PartNotes | null;
  /** The review screen: when the teacher marked this grade reviewed (null = not yet). */
  reviewedAt?: string | null;
  /** Story 01 A7: the files handed in (or so far), in order. */
  files?: WorkFile[] | null;
  /** Whose work the comments on it belong to: "s:<student>", or "g:<group>" for a group's text. */
  workOwner: string;
};
type History = { score: number | null; flag: Flag | null; comment: string; lateOverride: LateOverride | null; changedAt: string }[];

const putJson = async (url: string, body: unknown): Promise<{ ok: boolean; out: Record<string, unknown> }> => {
  const res = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return { ok: !!res?.ok, out: res ? await res.json().catch(() => ({})) : {} };
};
/** localStorage, or nothing where the browser doesn't allow it. */
const recall = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* not kept */ } };
/** Somewhere typing goes: letters and digits there are text, not keys. */
const typingIn = (el: Element | null) =>
  !!el?.closest('textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])');
const errorOf = (out: Record<string, unknown>): SaveError =>
  (["closed", "bad-score", "roster"] as const).find((e) => e === out.error) ?? "failed";

/**
 * Grading one assignment, a student at a time: their work on the left,
 * score, mark and comment on the right. Save moves to the next student at
 * once and the save runs behind it; leaving a student any other way saves
 * them too. Which student is open, what is typed and what is still being
 * saved live in DeskStore (src/lib/desk-store.ts).
 */
export default function GradeDesk({ assignment, students: initial, startWith, schoology = false, standards, lateRule = null, concerns: initialConcerns = [], suggestions: initialSuggestions = [], workComments, closed = false, d }: {
  /** Every comment on the assignment's written work. */
  workComments: WorkComment[];
  /** The work counts in a closed grading period: its grades can be read, not changed. */
  closed?: boolean;
  assignment: { id: string; courseId: string; points: number; kind: "online" | "offline" | "quiz"; gradesReleased: boolean; rubric: Rubric | null };
  students: DeskStudent[]; startWith?: string; schoology?: boolean; standards?: DeskStandards;
  /** The late policy for this assignment (null = late is a mark only). */
  lateRule?: Applied | null;
  /** The review screen: the teacher's integrity concerns and the open suggestions (never grades). */
  concerns?: Concern[]; suggestions?: Suggestion[];
  d: Dict;
}) {
  const parts = isParts(assignment.rubric), review = parts;
  // Suggestions: open ones for everyone; the form's `used` = this student's ones copied into it (settled by the save).
  const [sugg, setSugg] = useState(initialSuggestions);
  /** One save, as the store asks for it: the grade, then "reviewed". */
  const send = async (job: SaveJob): Promise<SaveAnswer> => {
    const f = job.form;
    let grades: Record<string, Grade | null> = {};
    if (job.grade) {
      const { ok, out } = await putJson("/api/grades", {
        assignmentId: assignment.id, studentId: job.studentId, group: job.group, score: job.score, flag: job.flag, comment: f.comment,
        ...(f.used.length ? { suggestions: f.used } : {}), ...(assignment.rubric && !parts ? { rubric: f.sel } : {}),
        ...(parts ? { parts: f.marks ?? {}, notes: f.notes ?? {} } : {}), ...(standards ? { levels: f.levels ?? {} } : {}), ...(lateRule ? { late: job.late } : {}),
      });
      if (!ok) return { ok: false, error: errorOf(out) };
      // Every member a group grade reached (just this student otherwise).
      grades = (out.grades ?? { [job.studentId]: out.grade }) as Record<string, Grade | null>;
      if (f.used.length) setSugg((all) => all.filter((x) => !f.used.includes(x.id)));
    }
    if (!job.review) return { ok: true, grades };
    const { ok, out } = await putJson(`/api/assignments/${assignment.id}/review`, { studentIds: job.grade ? Object.keys(grades) : job.ids, reviewed: true });
    if (!ok) return job.grade ? { ok: true, grades, reviewError: errorOf(out) } : { ok: false, error: errorOf(out) };
    return { ok: true, grades, reviewed: (out.reviewed ?? {}) as Record<string, string | null> };
  };
  const kind = { paper: assignment.kind === "offline", review };
  // With nobody asked for, it opens on the first one to grade.
  const [desk] = useState(() => new DeskStore<DeskStudent>(initial, startWith, { points: assignment.points, closed, ...kind, send }));
  // This teacher's own choices, kept in this browser.
  const [after, setAfterState] = useState<After>("todo");
  const [keysOn, setKeysState] = useState(true);
  const [showKeys, setShowKeys] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const keysRef = useRef(true);
  const setAfter = (v: After) => { desk.after = v; setAfterState(v); remember("sl:desk-after", v); };
  const setKeysOn = (on: boolean) => { keysRef.current = on; setKeysState(on); remember("sl:desk-keys", on ? "on" : "off"); };
  useLayoutEffect(() => {
    const a = recall("sl:desk-after");
    if (a === "next" || a === "stay") { desk.after = a; setAfterState(a); }
    if (recall("sl:desk-keys") === "off") { keysRef.current = false; setKeysState(false); }
  }, [desk]);
  const { students, id: openId, form, sort, error: saveFailed, saving, failed, said, saves } = useSyncExternalStore(desk.subscribe, desk.get, desk.get);
  const s = desk.current();
  const { score, flag, comment, sel, marks, notes, levels, lateMode, lateAmount, used, whole } = form;
  const edit = (patch: Partial<DeskForm>) => desk.edit(patch);
  const setScore = (v: string) => edit({ score: v });
  const setFlag = (v: Flag | "") => edit({ flag: v });
  const setComment = (v: string) => edit({ comment: v });
  const setNotes = (v: PartNotes | null) => edit({ notes: v });
  const top = standards?.labels.length ?? 0;
  const why = (e: SaveError) => (e === "closed" ? d.clNotSaved : e === "bad-score" ? d.badScore : e === "roster" ? d.rosterFailed : d.saveError);
  // Anything that isn't a save: a suggestion that couldn't be made, "reviewed" not taken off.
  const [other, setOther] = useState("");
  const error = saveFailed ? why(saveFailed) : other;
  const [history, setHistory] = useState<History | null>(null);
  const [showWriting, setShowWriting] = useState(false);
  const scoreRef = useRef<HTMLInputElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Comments on part of the work: not part of the grade, so a closed period doesn't stop them.
  const workNotes = useWorkNotes(assignment.id, workComments);
  const notesNow = useRef(workNotes);
  notesNow.current = workNotes;
  const workRef = useRef<WorkNotesHandle>(null);
  const filesRef = useRef<DeskFilesHandle>(null);
  const draft = workNotes.drafts[s.id] ?? null;
  // A group's text is the group's; its files may be each member's own.
  const textNotes = workNotes.comments.filter((x) => !x.pin && x.owner === s.workOwner);
  const fileNotes = workNotes.comments.filter((x) => x.pin && (x.owner === s.workOwner || x.owner === `s:${s.id}`));
  const noteDoes = {
    busy: workNotes.busy.includes(s.id), onDraft: (n: NoteDraft | null) => workNotes.setDraft(s.id, n), onOpen: (n: NoteDraft) => void workNotes.open(s.id, n),
    onSave: () => workNotes.save(s.id), onRemove: workNotes.remove, onDone: () => formRef.current?.focus({ preventScroll: true }),
  };
  const opened = useRef(false);
  const toScore = (preventScroll = false) => { scoreRef.current?.focus({ preventScroll }); scoreRef.current?.select(); };
  /** The rubric's rows on screen (levels to choose), and the button to stand on in one: the chosen level, else the first. */
  const rubricRows = () => [...(formRef.current?.querySelectorAll<HTMLElement>("[data-rubric-row]") ?? [])];
  const toRow = (row: HTMLElement | undefined, preventScroll = false) =>
    (row?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? row?.querySelector("button"))?.focus({ preventScroll });
  // The review screen (a sections-and-parts rubric): the enlarged part, the Grade / Student feedback tabs.
  const [zoom, setZoom] = useState<string | null>(null);
  const [tab, setTab] = useState<"grade" | "feedback">("grade");
  const view = desk.view();
  const pos = view.findIndex((x) => x.id === s.id);
  const go = (id: string | undefined) => { desk.go(id); };
  const left = students.filter((x) => toGrade(x, kind)).length;
  /** Whether saving goes to somebody else from here. */
  const moves = after !== "stay" && (pos < view.length - 1 || (after === "todo" && !closed && !!desk.todo()));
  const reviewedCount = students.filter((x) => x.reviewedAt).length;
  const [concerns, setConcerns] = useState(initialConcerns);
  const flagged = useMemo(() => new Set(concerns.flatMap((c) => c.studentIds)), [concerns]);
  const [copyFrom, setCopyFrom] = useState("");
  const mySugg = sugg.filter((x) => x.studentId === s.id && x.partId !== null);
  const nameOf = (id: unknown) => students.find((x) => x.id === id)?.name ?? "?";

  // Another student is open: before the next key, the score box holds THEIR score, chosen, so typing replaces it.
  // With a rubric and the number keys on, the keys start on its first row instead.
  useLayoutEffect(() => {
    setOther("");
    // A comment left half done on the last student's work is saved, like their grade.
    void notesNow.current.leave(openId);
    setBankOpen(false);
    setHistory(null);
    setShowWriting(false);
    setZoom(null);
    setTab("grade");
    // Scrolled down at the last student (a long comment): this one's work starts at the top again.
    const work = document.querySelector<HTMLElement>(".desk-work");
    if (opened.current && work && work.getBoundingClientRect().top < 0) work.scrollIntoView({ block: "start" });
    opened.current = true;
    const rows = keysRef.current && !closed ? rubricRows() : [];
    if (rows.length) toRow(rows[0], true); else toScore(true);
    // The open student stays in sight in a long list (only the list scrolls, never the page).
    const at = document.querySelector<HTMLElement>('.desk-list [aria-current="true"]'), list = at?.closest<HTMLElement>(".desk-list");
    if (at && list) {
      const a = at.getBoundingClientRect(), l = list.getBoundingClientRect();
      if (a.top < l.top || a.bottom > l.bottom) list.scrollTop += a.top - l.top - (l.height - a.height) / 2;
    }
  }, [openId, closed]);

  // Leaving the page. Closing it can only be warned about; a link waits for the saves; anything else (Back) sends them.
  const router = useRouter();
  const leaveWords = d.gdLeave;
  useEffect(() => {
    const unsaved = () => desk.unsaved() || notesNow.current.unsaved();
    const onUnload = (e: BeforeUnloadEvent) => { if (unsaved()) e.preventDefault(); };
    const onLink = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      if (!a?.href || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (a.hasAttribute("download") || (a.target && a.target !== "_self")) return;
      const to = new URL(a.href);
      if (to.origin !== location.origin || (to.pathname === location.pathname && to.search === location.search) || !unsaved()) return;
      e.preventDefault();
      e.stopPropagation();
      void Promise.all([desk.leave(), notesNow.current.leave()]).then((ok) => { if (ok.every(Boolean) || confirm(leaveWords)) router.push(to.pathname + to.search + to.hash); });
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onLink, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onLink, true);
      void desk.leave();
      void notesNow.current.leave();
    };
  }, [desk, router, leaveWords]);

  // The penalty as the form stands now, worked out like the gradebook does. "18 L" is a score and a mark, as in the gradebook.
  const override = overrideOf(form);
  const read = readScore(form, assignment.points);
  const typed = read?.score ?? null;
  const penalty = lateRule && typed !== null
    ? penaltyFor(lateRule, assignment.points, { score: typed, flag: read!.flag, autoDays: s.autoDays, override })
    : null;
  const dirty = desk.dirty();

  const levelsWith = (cur: Levels | null, standardId: string, level: number | null): Levels | null => {
    const next = { ...(cur ?? {}) };
    if (level === null) delete next[standardId]; else next[standardId] = level;
    return Object.keys(next).length ? next : null;
  };
  const setLevel = (standardId: string, level: number | null) => edit({ levels: levelsWith(levels, standardId, level) });

  // Choosing a level fills in the score from the rubric (the teacher can still change it).
  const pick = (criterionId: string, levelId: string | null) => {
    if (!assignment.rubric) return;
    const next = { ...(sel ?? {}) };
    if (levelId) next[criterionId] = levelId; else delete next[criterionId];
    const clean = Object.keys(next).length ? next : null;
    const { score: total } = rubricScore(assignment.rubric, clean);
    const patch: Partial<DeskForm> = { sel: clean, score: total === null ? "" : String(total) };
    // A row aligned to a standard fills in that standard's level too.
    const c = assignment.rubric.criteria.find((x) => x.id === criterionId);
    if (c?.standardId && standards?.list.some((x) => x.id === c.standardId)) {
      patch.levels = levelsWith(levels, c.standardId, levelsFromRubric(assignment.rubric, clean, top)[c.standardId] ?? null);
    }
    edit(patch);
  };

  /** A digit picks a level in the row the keys are on, then goes to the next row, and after the last one to the score. */
  const pickByKey = (key: string): boolean => {
    const rubric = assignment.rubric;
    if (!rubric || parts || closed) return false;
    const rows = rubricRows();
    let at = rows.findIndex((r) => r.contains(document.activeElement));
    if (at < 0) at = rows.findIndex((r) => !sel?.[r.dataset.rubricRow!]);
    const c = rubric.criteria.find((x) => x.id === rows[at]?.dataset.rubricRow);
    const level = c?.levels[levelKeys(c.levels).indexOf(key)];
    if (!c || !level) return false;
    flushSync(() => pick(c.id, level.id));
    if (at + 1 < rows.length) toRow(rows[at + 1]); else toScore();
    return true;
  };
  const onKey = (e: KeyboardEvent) => {
    const at = document.activeElement, el = e.target instanceof Element ? e.target : null;
    if (e.defaultPrevented || e.isComposing || e.altKey || document.querySelector("dialog[open]")) return;
    // Only on this screen, not in the top bar, the Desk tools or anything else on the page.
    if (at && at !== document.body && !at.closest(".desk")) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key !== "Enter" || e.repeat || (closed && !review)) return;
      e.preventDefault();
      desk.save({ move: true, review });
      return;
    }
    if (el === scoreRef.current && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      if (!e.repeat) desk.step(e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (typingIn(el)) {
      if (e.key === "Escape") { e.preventDefault(); formRef.current?.focus({ preventScroll: true }); }
      return;
    }
    const k = keysOn && !e.repeat ? deskKey(e.key) : null;
    if (!k) return;
    if (k.do === "level") { if (pickByKey(k.key)) e.preventDefault(); return; }
    e.preventDefault();
    switch (k.do) {
      case "next": desk.step(1); break;
      case "previous": desk.step(-1); break;
      case "todo": desk.goTodo(); break;
      case "save": if (!closed) desk.save({ move: false }); break;
      case "flag": if (!closed) setFlag(flag === k.flag ? "" : k.flag); break;
      case "help": setShowKeys(true); break;
      case "score": flushSync(() => setTab("grade")); toScore(); break;
      case "comment": flushSync(() => setTab("feedback")); commentRef.current?.focus(); break;
      case "bank": if (!closed) { setTab("feedback"); setBankOpen(true); } break;
      case "work": (workRef.current ?? filesRef.current)?.open(); break;
      case "rubric": {
        flushSync(() => setTab("grade"));
        const rows = rubricRows();
        if (rows.length) toRow(rows[0]); else formRef.current?.querySelector<HTMLElement>(".desk-lock input:not([readonly])")?.focus();
        break;
      }
    }
  };
  // Set again on every draw, so a key always meets what is on screen.
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // Scoring parts fills in the total once EVERY part is scored; until then there is no score
  // (the server works it out from the parts the same way, so a half-marked paper never saves a total).
  const mark = (next: PartMarks | null) => {
    if (!assignment.rubric) return;
    const { score: total, complete } = partsScore(assignment.rubric, next);
    edit({ marks: next, score: total === null || !complete ? "" : String(total) });
  };
  const fromParts = parts ? partsScore(assignment.rubric!, marks) : null;
  // Parts scored: the score is theirs (read-only here); with none scored the teacher may type one.
  const scoreFromParts = !!fromParts && fromParts.score !== null;
  const partCount = parts ? assignment.rubric!.sections!.reduce((n, x) => n + x.parts.length, 0) : 0;
  const partsDone = parts && marks ? Object.values(marks).filter((m) => typeof m.score === "number").length : 0;
  const built = parts ? feedbackFromParts(assignment.rubric!, marks) : "";
  const buildFeedback = () => {
    if (comment.trim() && comment.trim() !== built && !confirm(d.prReplaceFeedback)) return;
    setComment(built);
  };

  /** Takes "reviewed" off again, once any save on its way has landed. */
  const unreview = async (ids: string[]) => {
    setOther("");
    await desk.settled();
    const { ok, out } = await putJson(`/api/assignments/${assignment.id}/review`, { studentIds: ids, reviewed: false });
    if (!ok) { setOther(why(errorOf(out))); return; }
    const got = (out.reviewed ?? {}) as Record<string, string | null>;
    desk.patchStudents((x) => (x.id in got ? { ...x, reviewedAt: got[x.id] } : x));
  };

  /** "Use it": the suggestion goes into the form (not the grade); Save makes it the grade. */
  const applySuggestion = (list: Suggestion[]) => {
    let m = marks, n = notes;
    for (const x of list) {
      if (!x.partId) continue;
      m = { ...(m ?? {}), [x.partId]: { score: x.score ?? m?.[x.partId]?.score ?? null, message: x.message || m?.[x.partId]?.message || "" } };
      if (x.note) n = { ...(n ?? {}), [x.partId]: x.note };
    }
    mark(m);
    edit({ notes: n, used: [...new Set([...used, ...list.map((x) => x.id)])] });
  };
  const skipSuggestion = async (x: Suggestion) => {
    const res = await fetch(`/api/assignments/${assignment.id}/suggestions`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: x.id, action: "skip" }) }).catch(() => null);
    if (res?.ok) { setSugg((all) => all.filter((y) => y.id !== x.id)); edit({ used: desk.get().form.used.filter((id) => id !== x.id) }); }
  };
  const suggestFrom = async () => {
    if (!copyFrom) return;
    setOther("");
    const res = await fetch(`/api/assignments/${assignment.id}/suggestions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ studentId: s.id, from: copyFrom }) }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setOther(out.error === "roster" ? d.rosterFailed : d.saveError); return; }
    const got: Suggestion[] = out.suggestions ?? [];
    if (!got.length) { setOther(d.sgNothing.replace("{name}", nameOf(copyFrom))); return; }
    const parts = new Set(got.map((x) => x.partId));
    setSugg((all) => [...all.filter((x) => !(x.studentId === s.id && parts.has(x.partId))), ...got]);
  };
  /** A part's open suggestion, under its question: what made it, the values, Use it / Skip. */
  const suggestionFor = (partId: string) => {
    const x = mySugg.find((y) => y.partId === partId);
    if (!x) return null;
    const inUse = used.includes(x.id);
    const from = x.source === "copy" ? d.sgFromStudent.replace("{name}", nameOf(x.detail?.from)) : d.sgFromOther.replace("{source}", x.source);
    return (
      <div className={`suggestion${inUse ? " is-used" : ""}`} role="group" aria-label={d.sgOne}>
        <p className="suggestion-head">💡 {d.sgOne} · <span className="muted">{from}</span></p>
        <p style={{ margin: 0, fontSize: 14 }}>
          {x.score !== null && <b>{x.score} </b>}{x.message && <span>“{x.message}”</span>}
          {x.note && <span className="muted" style={{ display: "block", fontSize: 13 }}>{d.prNote}: {x.note}</span>}
        </p>
        {inUse
          ? <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>{d.sgUsed}</p>
          : (
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <button type="button" className="btn btn-sm" onClick={() => applySuggestion([x])}>{d.sgUse}</button>
              <button type="button" className="btn btn-sm" onClick={() => skipSuggestion(x)}>{d.sgSkip}</button>
            </div>
          )}
      </div>
    );
  };

  const loadHistory = async () => {
    const res = await fetch(`/api/grades?assignmentId=${assignment.id}&studentId=${encodeURIComponent(s.id)}`, { cache: "no-store" });
    if (res.ok) setHistory((await res.json()).history);
  };

  // A quiz question scored on the left: the grade the quiz wrote comes back here.
  const quizGrade = (g: Grade | null) => {
    if (!g) return;
    desk.patchStudents((x) => (x.id === s.id ? { ...x, score: g.score, flag: g.flag, comment: g.comment, levels: g.levels } : x));
    // Only while that student is still the one open.
    if (desk.get().id === s.id) edit({ score: g.score === null ? "" : String(g.score), flag: g.flag || "", levels: g.levels });
  };

  const lateWords = (o: LateOverride) => ("waive" in o ? d.lateWaived : "percent" in o ? `${o.percent}%` : `${d.schoolDaysLate}: ${o.days}`);
  const flagLabel = (f: Flag | null) => (f === "missing" ? d.missing : f === "late" ? d.late : f === "exempt" ? d.exempt : "");

  return (
    <div className="desk">
      <nav className="card desk-list" aria-label={d.students}>
        <div className="seg desk-sort" role="group" aria-label={d.rvSort}>
          {(["name", "low", "todo"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={sort === k} onClick={() => desk.setSort(k)}>
              {k === "name" ? d.rvSortName : k === "low" ? d.rvSortLow : d.rvSortTodo}
            </button>
          ))}
        </div>
        {review && (
          <p className="desk-progress" aria-live="polite">
            <span>{d.rvProgress.replace("{n}", String(reviewedCount)).replace("{total}", String(students.length))}</span>
            <span className="bar" aria-hidden="true"><i style={{ width: `${students.length ? (100 * reviewedCount) / students.length : 0}%` }} /></span>
          </p>
        )}
        <ul>
          {view.map((x) => (
            <li key={x.id}>
              <button type="button" aria-current={x.id === s.id ? "true" : undefined} onClick={() => go(x.id)}>
                <span className="grow">{x.name}{x.group && <span className="muted" style={{ display: "block", fontSize: 12 }}>{x.group.name}</span>}</span>
                {review && x.late && <span className="chip chip-late desk-mark">{d.late}</span>}
                {review && flagged.has(x.id) && <span className="desk-flagged" title={d.icFlagged} aria-label={d.icFlagged}>⚑</span>}
                {review && x.reviewedAt && <span className="desk-reviewed" title={d.rvReviewed} aria-label={d.rvReviewed}>✓</span>}
                {x.score !== null
                  ? <b>{x.score}{review ? <span className="muted" style={{ fontWeight: 400 }}>/{assignment.points}</span> : null}</b>
                  : x.flag ? <span className={`chip chip-${x.flag}`}>{flagLabel(x.flag)}</span>
                  : assignment.kind !== "offline" && x.submittedAt ? <span className="chip chip-done">{d.handedIn}</span>
                  : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section className="card desk-work" aria-labelledby="desk-name">
        <div className="row">
          <h2 id="desk-name" className="grow" style={{ fontSize: 22 }}>{s.name}{s.group && <span className="muted" style={{ display: "block", fontSize: 14, fontWeight: 400 }}>{s.group.name} · {students.filter((x) => s.group!.ids.includes(x.id)).map((x) => x.name).join(", ")}</span>}</h2>
          {assignment.kind !== "offline" && (s.submittedAt
            ? <span className={`chip ${s.late ? "chip-late" : "chip-done"}`}>{d.handedIn} · <time suppressHydrationWarning>{new Date(s.submittedAt).toLocaleString()}</time>{s.late ? ` · ${d.late}` : ""}</span>
            : <span className="chip">{s.body || s.files?.length ? d.workingOn : d.notHandedIn}</span>)}
        </div>
        {assignment.kind === "quiz"
          ? <QuizReview key={s.id} assignmentId={assignment.id} studentId={s.id} points={assignment.points} onGrade={quizGrade} d={d} />
          : assignment.kind === "online"
          ? (s.body
            ? (
              // Its own key: the writing record below already uses the id, and two the same keep the last student's on screen.
              <WorkNotes key={`w-${s.id}`} ref={workRef} courseId={assignment.courseId} text={s.body} comments={textNotes}
                draft={draft?.pin ? null : draft} error={draft?.pin ? null : workNotes.errors[s.id] ?? null} {...noteDoes} d={d}>
                {(mark) => (review
                  ? <ReviewWork rubric={assignment.rubric!} body={s.body!} marks={marks} current={zoom} onOpen={setZoom} mark={mark} d={d} />
                  : <div className="work-text">{mark(s.body!, 0)}</div>)}
              </WorkNotes>
            )
            : s.files?.length ? null : <p className="empty">{d.noWork}</p>)
          : <p className="muted">{d.kindOffline}</p>}
        {assignment.kind === "online" && atlasLinksIn(s.body).length > 0 && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }} aria-label={d.studentMapsLabel}>
            {atlasLinksIn(s.body).map((href, i) => (
              <a key={href} className="btn" href={href} target="_blank" rel="noopener noreferrer">
                {d.openStudentMap}{atlasLinksIn(s.body).length > 1 ? ` ${i + 1}` : ""} ↗
              </a>
            ))}
          </div>
        )}
        {assignment.kind === "online" && (!!s.files?.length || fileNotes.length > 0) && (
          <DeskFiles key={`f-${s.id}`} ref={filesRef} assignmentId={assignment.id} studentId={s.id} files={s.files ?? []} handed={!!s.submittedAt} d={d}
            notes={{ courseId: assignment.courseId, comments: fileNotes, first: textNotes.length + 1, draft: draft?.pin ? draft : null, error: draft?.pin ? workNotes.errors[s.id] ?? null : null, ...noteDoes }} />
        )}
        {assignment.kind === "online" && (s.body || !!s.files?.length) && (
          <p style={{ margin: "8px 0 0" }}><a href={`/api/assignments/${assignment.id}/download?student=${encodeURIComponent(s.id)}`} download className="btn btn-sm">⬇ {d.zipOne}</a></p>
        )}
        {assignment.kind === "online" && s.body !== null && (
          // Loaded on request, for one student at a time.
          <details className="writing-process" key={s.id} onToggle={(e) => setShowWriting(e.currentTarget.open)}>
            <summary>{d.writingProcess}</summary>
            {showWriting && <WritingReplay assignmentId={assignment.id} studentId={s.id} d={d} />}
          </details>
        )}
      </section>

      <form ref={formRef} tabIndex={-1} className="card desk-form" onSubmit={(e) => { e.preventDefault(); if (!closed || review) desk.save({ move: true, review }); }}
        // Enter held down must not run through the class.
        onKeyDown={(e) => { if (e.key === "Enter" && e.repeat && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault(); }}>
        {review && (
          <div className="seg desk-tabs" role="tablist" aria-label={d.rvTabs}>
            <button type="button" role="tab" id="tab-grade" aria-controls="panel-grade" aria-selected={tab === "grade"} onClick={() => setTab("grade")}>{d.rvTabGrade}</button>
            <button type="button" role="tab" id="tab-feedback" aria-controls="panel-feedback" aria-selected={tab === "feedback"}
              onClick={() => { setTab("feedback"); if (!closed && !comment.trim() && built) setComment(built); }}>{d.prFeedback}</button>
          </div>
        )}
        <div id="panel-grade" role={review ? "tabpanel" : undefined} aria-labelledby={review ? "tab-grade" : undefined} hidden={review && tab !== "grade"}>
        {review && (
          <div className="review-tools stack" style={{ gap: 8, marginBottom: 12 }}>
            <IntegrityDrawer assignmentId={assignment.id} rubric={assignment.rubric} currentId={s.id} concerns={concerns} onConcerns={setConcerns}
              students={students.map((x) => ({ id: x.id, name: x.name, body: x.body }))} d={d} />
            {concerns.filter((c) => c.studentIds.includes(s.id)).map((c) => (
              <p key={c.id} className={`ic-box ic-${c.level}`}>
                <b>{c.level === "high" ? d.icHigh : c.level === "medium" ? d.icMedium : d.icNote}:</b> {c.evidence}
                <span className="muted" style={{ display: "block", fontSize: 12 }}>{d.icNoDeduction}</span>
              </p>
            ))}
            <details className="sg-tools">
              <summary>💡 {d.sgTitle}{mySugg.length ? ` (${mySugg.length})` : ""}</summary>
              <p className="muted" style={{ fontSize: 12, margin: "4px 0 6px" }}>{d.sgHint}</p>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <label htmlFor="sg-from" className="sr-only">{d.sgFromLabel}</label>
                <select id="sg-from" className="field" style={{ flex: 1, minWidth: 140 }} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                  <option value="">{d.sgFromLabel}</option>
                  {students.filter((x) => x.id !== s.id && (x.parts || x.notes)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                <button type="button" className="btn btn-sm" disabled={!copyFrom} onClick={suggestFrom}>{d.sgSuggest}</button>
              </div>
              {mySugg.filter((x) => !used.includes(x.id)).length > 1 && (
                <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => applySuggestion(mySugg.filter((x) => !used.includes(x.id)))}>
                  {d.sgUseAll.replace("{n}", String(mySugg.filter((x) => !used.includes(x.id)).length))}
                </button>
              )}
            </details>
          </div>
        )}
        <fieldset disabled={closed} className="desk-lock">
        {assignment.rubric && (
          <div className="fieldset" style={{ marginTop: 0 }}>
            <p className="flabel" style={{ fontWeight: 700, fontSize: 14, margin: "0 0 6px" }}>{d.rubric}</p>
            {parts
              ? <PartsGrader key={s.id} rubric={assignment.rubric} marks={marks} notes={notes} onMarks={mark} onNotes={setNotes} onOpen={setZoom} extra={suggestionFor} d={d} />
              : <RubricView rubric={assignment.rubric} selection={sel} onPick={pick} keys={keysOn && !closed} d={d} />}
          </div>
        )}
        {standards && standards.list.length > 0 && (
          <div className="fieldset" style={assignment.rubric ? undefined : { marginTop: 0 }}>
            <p className="flabel" style={{ fontWeight: 700, fontSize: 14, margin: "0 0 2px" }}>{d.proficiency}</p>
            <p className="muted" style={{ fontSize: 12, margin: "0 0 6px" }}>{d.levelsHint}</p>
            {standards.list.map((st) => (
              <fieldset key={st.id} style={{ border: 0, padding: 0, margin: "0 0 8px" }}>
                <legend style={{ fontSize: 14, marginBottom: 4 }}><b>{st.code}</b>{st.description ? <span className="muted"> · {st.description}</span> : null}</legend>
                <div className="seg seg-wrap">
                  <button type="button" aria-pressed={levels?.[st.id] === undefined} onClick={() => setLevel(st.id, null)}>{d.notScored}</button>
                  {standards.labels.map((label, k) => {
                    const lv = top - k;
                    return (
                      <button key={lv} type="button" aria-pressed={levels?.[st.id] === lv} onClick={() => setLevel(st.id, lv)}>
                        {lv} · {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        )}
        <div className="fieldset" style={assignment.rubric || standards?.list.length ? undefined : { marginTop: 0 }}>
          <label htmlFor="g-score">{d.score} <span className="muted" style={{ fontWeight: 400 }}>{d.outOf} {assignment.points}</span></label>
          <input id="g-score" ref={scoreRef} className="field score-input" inputMode="decimal" value={score}
            readOnly={scoreFromParts} aria-describedby={scoreFromParts ? "g-score-parts" : undefined}
            onChange={(e) => setScore(e.target.value)} aria-invalid={error === d.badScore} autoComplete="off" />
          {scoreFromParts && (
            <p id="g-score-parts" className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
              {fromParts!.complete ? d.prScoreFromParts
                : d.prScoreIncomplete.replace("{done}", String(partsDone)).replace("{all}", String(partCount)).replace("{sofar}", String(fromParts!.score))}
            </p>
          )}
        </div>
        <fieldset className="fieldset" style={{ border: 0, padding: 0 }}>
          <legend className="flabel" style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>{d.flag}</legend>
          <div className="seg">
            {(["", "missing", "late", "exempt"] as const).map((f) => (
              <button key={f || "none"} type="button" aria-pressed={flag === f} onClick={() => setFlag(f)}>
                {f ? flagLabel(f) : d.none}
              </button>
            ))}
          </div>
        </fieldset>
        {penalty && typed !== null && (
          <fieldset className="fieldset late-box" style={{ border: 0, padding: 0 }}>
            <legend className="flabel" style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{d.latePenalty}</legend>
            <p className="muted" style={{ fontSize: 13, margin: "0 0 6px" }}>
              {lateRule!.name ? `${lateRule!.name}: ` : ""}{ruleText(lateRule!, d)}
              {s.autoDays === 0 && lateMode === "policy" ? <> · {d.sabbathOnlyLate}</> : null}
            </p>
            <p style={{ margin: "0 0 6px", fontSize: 15 }}>
              {d.rawScore} <b>{typed}</b> · −{penalty.percent}% ({d.schoolDaysLate}: {penalty.days}) · {d.countsAs} <b>{finalScore(typed, penalty)}</b>
            </p>
            <div className="seg seg-wrap">
              {(["policy", "waive", "percent", "days"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={lateMode === m} onClick={() => {
                  edit({ lateMode: m, ...(m === "percent" ? { lateAmount: String(penalty.percent) } : m === "days" ? { lateAmount: String(penalty.days) } : {}) });
                }}>
                  {m === "policy" ? d.useThePolicy : m === "waive" ? d.waivePenalty : m === "percent" ? d.setPenaltyPct : d.setDaysLate}
                </button>
              ))}
            </div>
            {(lateMode === "percent" || lateMode === "days") && (
              <div style={{ marginTop: 6 }}>
                <label htmlFor="g-late" className="sr-only">{lateMode === "percent" ? d.setPenaltyPct : d.setDaysLate}</label>
                <input id="g-late" className="field" style={{ width: 110 }} inputMode="decimal" value={lateAmount}
                  onChange={(e) => edit({ lateAmount: e.target.value })} autoComplete="off" />
              </div>
            )}
          </fieldset>
        )}
        </fieldset>
        </div>
        <div className="fieldset" id="panel-feedback" role={review ? "tabpanel" : undefined} aria-labelledby={review ? "tab-feedback" : undefined}
          hidden={review && tab !== "feedback"} style={review ? { marginTop: 12 } : undefined}>
          <div className="row" style={{ gap: 8 }}>
            <label htmlFor="g-comment" className="grow">{parts ? d.prFeedback : d.comment}</label>
            {parts && <button type="button" className="btn btn-sm" disabled={closed || !built || built === comment} onClick={buildFeedback}>{d.prBuild}</button>}
          </div>
          {parts && <p className="muted" style={{ fontSize: 12, margin: "2px 0 4px" }}>{d.prFeedbackHint}</p>}
          <textarea id="g-comment" ref={commentRef} className="field" rows={review ? 12 : 5} maxLength={5000} value={comment} readOnly={closed} onChange={(e) => setComment(e.target.value)} />
          {!closed && (
            <CommentBank courseId={assignment.courseId} open={bankOpen} onOpen={setBankOpen} text={comment} d={d}
              onUse={(body) => {
                const now = desk.get().form.comment.trimEnd(), next = now ? `${now}\n${body}` : body;
                if (next.length > 5000) return false;
                setComment(next);
                return true;
              }}
              onDone={() => commentRef.current?.focus()} />
          )}
        </div>
        {s.group && (
          <label className="check" style={{ marginTop: 10, whiteSpace: "normal" }}>
            <input type="checkbox" checked={whole} onChange={(e) => edit({ whole: e.target.checked })} />
            {d.gaWholeGroup.replace("{group}", s.group.name)}
          </label>
        )}
        <p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }}>{assignment.gradesReleased ? d.gradesReleasedNote : d.gradesHiddenNote}</p>
        {schoology && <SchoologyScores assignmentId={assignment.id} studentId={s.id} refresh={saves} d={d} />}
        {error && <p className="notice notice-bad" role="alert" style={{ marginTop: 10 }}>{error}</p>}
        {/* Saves that came back refused after the teacher had moved on: what was typed is kept with the student. */}
        {failed.map((f) => (
          <div key={f.id} className="notice notice-bad stack" role="alert" style={{ marginTop: 10, gap: 6 }}>
            <span>{d.gdFailed.replace("{name}", f.name).replace("{why}", why(f.error))}</span>
            <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => go(f.id)}>{d.gdBackTo.replace("{name}", f.name)}</button>
          </div>
        ))}
        {students.filter((x) => x.id !== s.id && workNotes.errors[x.id]).map((x) => (
          <div key={`n-${x.id}`} className="notice notice-bad stack" role="alert" style={{ marginTop: 10, gap: 6 }}>
            <span>{d.wcNotSaved.replace("{name}", x.name)}</span>
            <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => go(x.id)}>{d.gdBackTo.replace("{name}", x.name)}</button>
          </div>
        ))}
        <p role="status" className="muted desk-said">
          {saving.length > 0 ? d.gdSaving
            : said?.kind === "saved" ? d.gdSaved.replace("{name}", said.name).replace("{grade}", [said.score, flagLabel(said.flag)].filter((x) => x !== null && x !== "").join(" · ") || d.gdCleared)
            : ""}
          {!saving.length && (said?.kind === "saved" ? " · " : "")}
          {!saving.length && !closed && !review && (left ? d.gdLeft.replace("{n}", String(left)) : d.gdAllDone)}
        </p>
        {review && (
          <p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
            {s.reviewedAt
              ? <>✓ {d.rvReviewedAt} <time suppressHydrationWarning>{new Date(s.reviewedAt).toLocaleString()}</time> · <button type="button" className="link-btn" onClick={() => unreview(s.group && whole ? s.group.ids : [s.id])}>{d.rvUnmark}</button></>
              : d.rvNotReviewed}
          </p>
        )}
        <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
          <button type="button" className="btn" disabled={pos <= 0} onClick={() => go(view[pos - 1]?.id)}>← {d.previous}</button>
          <span className="spacer" style={{ flex: 1 }} />
          {!closed && <button type="button" className="btn" disabled={!dirty} onClick={() => desk.save({ move: false })}>{d.save}</button>}
          {closed && !review
            ? <button type="button" className="btn btn-primary" disabled={pos >= view.length - 1} onClick={() => go(view[pos + 1]?.id)}>{d.nextStudent} →</button>
            : review
            ? <button type="submit" className="btn btn-primary">{moves ? `${d.rvMarkNext} →` : d.rvMark}</button>
            : <button type="submit" className="btn btn-primary">{!moves ? d.save : after === "todo" && desk.todo() ? `${d.gdSaveTodo} →` : `${d.save} · ${d.nextStudent} →`}</button>}
        </div>
        <div className="desk-after">
          {!closed && (
            <>
              <label htmlFor="g-after" className="muted" style={{ fontSize: 13 }}>{d.gdAfter}</label>
              <select id="g-after" className="field" value={after} onChange={(e) => setAfter(e.target.value as After)}>
                <option value="todo">{d.gdAfterTodo}</option>
                <option value="next">{d.gdAfterNext}</option>
                <option value="stay">{d.gdAfterStay}</option>
              </select>
            </>
          )}
          <button type="button" className="btn btn-sm" onClick={() => setShowKeys(true)}>{d.kbTitle}</button>
        </div>
        <div style={{ marginTop: 14 }}>
          {history === null
            ? <button type="button" className="btn btn-sm" onClick={loadHistory}>{d.history}</button>
            : (
              <>
                <p className="label">{d.history}</p>
                {history.length === 0 ? <p className="empty" style={{ fontSize: 13 }}>—</p> : (
                  <ul className="list" style={{ fontSize: 13 }}>
                    {history.map((h, k) => (
                      <li key={k} style={{ padding: "6px 0" }}>
                        <span className="grow">{h.score ?? "—"}{h.flag ? ` · ${flagLabel(h.flag)}` : ""}{h.lateOverride ? ` · ${d.latePenalty}: ${lateWords(h.lateOverride)}` : ""}{h.comment ? ` · “${h.comment.slice(0, 60)}”` : ""}</span>
                        <time className="muted" suppressHydrationWarning>{new Date(h.changedAt).toLocaleString()}</time>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
        </div>
      </form>
      <DeskKeys open={showKeys} on={keysOn} rubric={!!assignment.rubric && !parts} onOn={setKeysOn} onClose={() => setShowKeys(false)} d={d} />
      {review && (
        <PartZoom rubric={assignment.rubric!} partId={zoom} body={assignment.kind === "online" ? s.body : null}
          marks={marks} notes={notes} onMarks={mark} onNotes={setNotes} onPart={setZoom} onClose={() => setZoom(null)} extra={suggestionFor} d={d} />
      )}
    </div>
  );
}
