import { ltiToolMode } from "@/lib/lti-switch";
import { isParts, partsScore } from "@/lib/rubric";
import { assignmentPenalties } from "@/lib/gradebook";
import { lockedBy } from "@/lib/period-lock";
import { finalScore } from "@/lib/late-policy";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireMe } from "@/lib/auth";
import { assignmentAccess, ctx, lang, otherClasses, studentsOf } from "@/lib/access";
import { DuplicatePanel } from "@/components/Duplicate";
import { dupWords } from "@/lib/dup-words";
import { getSubmission, isClosed, isLate, listSubmissions } from "@/lib/assignments";
import { workStatus, type WorkItem } from "@/lib/family";
import { handInStep } from "@/lib/hand-in-view";
import { listGroupSets } from "@/lib/group-sets";
import { assignmentGroups, groupState, listGroupWork } from "@/lib/group-work";
import GroupHandIn from "@/components/GroupHandIn";
import GroupWorkEditor from "@/components/GroupWorkEditor";
import GradingMaterials from "@/components/GradingMaterials";
import { listMaterials } from "@/lib/grading-materials";
import { gradesFor, listCategories } from "@/lib/grades";
import { listUnits, unitChoices } from "@/lib/units";
import { courseGrading, listStandards } from "@/lib/standards";
import { standardOptions } from "@/lib/standards-library";
import { dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { ClassHeader } from "@/components/ClassHeader";
import { When } from "@/components/When";
import AssignmentEditor from "@/components/AssignmentEditor";
import { uploadsOn } from "@/lib/files";
import SubmissionEditor from "@/components/SubmissionEditor";
import { myFiles, takesFiles, takesText } from "@/lib/work-files";
import { filesOf, releasedComments, textOf } from "@/lib/work-comments";
import { CommentedWork } from "@/components/WorkText";
import ReadAloud from "@/components/ReadAloud";
import RubricView from "@/components/RubricView";
import Instructions from "@/components/Instructions";
import SchoologyScores from "@/components/SchoologyScores";
import { placements } from "@/lib/lti-dl";
import { StandardsList, WorkChip } from "@/components/Work";
import type { StandardsView } from "@/lib/gradebook";
import { alignedStandards } from "@/lib/standards-math";
import QuizTaker from "@/components/QuizTaker";
import AssignmentLock from "@/components/AssignmentLock";
import LockdownCard from "@/components/LockdownCard";
import LockdownGate from "@/components/LockdownGate";
import { lockdownState } from "@/lib/lockdown";
import { kioskReady } from "@/lib/verified-access";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { attemptsOf, closeExpired, QUIZ_GRADER, studentQuiz, syncGrade } from "@/lib/quiz-store";
import { closeQuizForTeacher } from "@/lib/quiz-sync";
import { passBack } from "@/lib/lti-passback";
import { syncMyToolScore, syncToolScores } from "@/lib/lti-tool-sync";
import { linkForAssignment, getTool } from "@/lib/lti-platform";
import { toolScores } from "@/lib/lti-platform-ags";

export const dynamic = "force-dynamic";

export default async function AssignmentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMe();
  const { id } = await params;
  const L = await lang();
  const d = dict(L);
  const access = await assignmentAccess(id);
  if (!access) notFound();
  const { me, course, assignment: a } = access;
  const c = ctx(me);
  const crumbs = null;
  const below = <ClassHeader course={course} d={d} />;

  if (course.role === "teacher") {
    await closeQuizForTeacher(access);
    await syncToolScores(access, [a]);
    const toolLink = await linkForAssignment(me.tenantId, a.id);
    const tool = toolLink ? await getTool(me.tenantId, toolLink.toolId) : null;
    const sent = toolLink ? await toolScores(me.tenantId, a.id) : [];
    const [units, categories, placed, options, attempts, sets, groups, work, subs, materials, graded] = await Promise.all([
      listUnits(c, course.id), listCategories(c, course.id), (ltiToolMode() ? placements(me.tenantId, "assignment", a.id) : Promise.resolve([])) /* Schoology status only while tool mode is on */,
      standardOptions(c, course.id), a.kind === "quiz" ? attemptsOf(c, a.id) : Promise.resolve([]),
      listGroupSets(c, course.id), assignmentGroups(c, a), listGroupWork(c, a.id), listSubmissions(c, a.id),
      listMaterials(c, a.id),
      // Whether anyone is graded yet: the parts rubric editor warns before a part changes under their marks.
      gradesFor(c, a.id).then((g) => g.some((x) => x.score !== null || !!x.parts)),
    ]);
    const [lock, roster, closed] = await Promise.all([lockdownState(c, a.id), studentsOf(access), lockedBy(me.tenantId, a)]);
    const others = await otherClasses(me, course.id);
    const handed = new Set(subs.filter((s) => s.submittedAt).map((s) => s.studentId));
    return (
      <>
        <TopBar crumbs={crumbs} below={below} />
        <main className="page">
          <AssignmentEditor initial={a} d={d} canUpload={uploadsOn()}
            units={unitChoices(units).map((u) => ({ id: u.id, name: u.label }))}
            categories={categories.map((k) => ({ id: k.id, name: k.name }))}
            standards={options}
            attempted={new Set(attempts.filter((x) => x.submittedAt).map((x) => x.studentId)).size}
            groupSets={sets.map((g) => ({ id: g.id, name: g.name }))} graded={graded} closed={closed ?? ""} />
          <section className="card stack" style={{ marginTop: 24, gap: 8 }} aria-labelledby="dup-title">
            <h2 id="dup-title" className="label">{d.dupTitle}</h2>
            <DuplicatePanel courseId={course.id} item={`assignment:${a.id}`} classes={others} w={dupWords(d)} hint={false} />
            <span className="muted" style={{ fontSize: 13 }}>{d.dupHintSaved}</span>
          </section>
          {a.kind !== "offline" && <AssignmentLock assignmentId={a.id} closesAt={a.closesAt} quiz={a.kind === "quiz"} d={d} lang={L} schoolZone={SCHOOL_TZ} />}
          {a.kind !== "offline" && (
            <LockdownCard assignmentId={a.id} on={a.lockdown} quitCode={lock.quitCode} exceptions={lock.exceptions}
              students={roster.ok ? roster.students.map((s) => ({ id: s.id, name: s.name })) : null} kioskReady={kioskReady()} d={d} />
          )}
          {/* Answer keys and grading materials (A11): teacher-only, never part of the assignment students get. */}
          <GradingMaterials assignmentId={a.id} courseId={course.id} initial={materials} editable canUpload={uploadsOn()} d={d} />
          {groups && (
            <GroupHandIn assignmentId={a.id} mode={a.kind === "online" ? a.groupHandIn : "each"} paper={a.kind !== "online"} submitterBy={a.groupSubmitter} d={d}
              groups={groups.map((g) => ({
                id: g.id, name: g.name,
                members: g.members.map((m) => ({ id: m.id, name: m.name, handedIn: handed.has(m.id) })),
                submitter: work.get(g.id)?.submitter ?? null, submittedAt: work.get(g.id)?.submittedAt ?? null,
              }))} />
          )}
          {toolLink && (
            <section className="card stack" style={{ marginTop: 24, gap: 8 }} aria-labelledby="tool-title">
              <h2 id="tool-title" className="label"><span className="shape s-square" style={{ marginRight: 8 }} />{d.toolFrom}: {tool?.name ?? d.toolRemovedShort}</h2>
              <p className="muted" style={{ margin: 0 }}>{d.toolAssignmentHint}</p>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                {d.toolScoresWritten}: {sent.filter((s) => s.status === "written").length} · {d.toolScoresWaiting}: {sent.filter((s) => s.status === "waiting").length}
                {sent.some((s) => s.status === "refused") && <> · {d.toolScoresRefused}: {sent.filter((s) => s.status === "refused").length}</>}
              </p>
              {tool && <div><a className="btn" href={`/lti/tool/launch?link=${toolLink.id}&target=window`} target="_blank" rel="noopener">{d.toolOpen} ↗</a></div>}
            </section>
          )}
          {placed.length > 0 && <div style={{ marginTop: 24 }}><SchoologyScores assignmentId={a.id} d={d} /></div>}
        </main>
      </>
    );
  }

  // A student: their own work, and their grade once it's released.
  // A quiz attempt left open past its time is handed in now, with what was saved.
  if (a.kind === "quiz" && (await closeExpired(c, a, me.id)).length) {
    if (await syncGrade({ tenantId: me.tenantId, userId: QUIZ_GRADER }, a, me.id, new Set([me.id]))) await passBack(access, me.id);
  }
  await syncMyToolScore(access, a);
  const toolLink = await linkForAssignment(me.tenantId, a.id);
  const quizView = a.kind === "quiz" ? await studentQuiz(c, a) : null;
  const [submission, grades, grading, allStandards, group, files] = await Promise.all([
    getSubmission(c, a.id, me.id), gradesFor(c, a.id), courseGrading(c, course.id), listStandards(c, course.id),
    a.groupSetId ? groupState(c, a, me.id) : Promise.resolve(null),
    takesFiles(a) ? myFiles(c, a).then((f) => f.files) : Promise.resolve(null),
  ]);
  const text = takesText(a);
  // Stopped accepting work (migration 044): read-only, and the server refuses every write too.
  const closed = isClosed(a);
  // Needs the locked browser and isn't in it (lockdown.ts): the way in, instead of the work. What's handed in stays readable.
  const finished = quizView ? !!quizView.allowed && quizView.attempts.length >= quizView.allowed : !!submission?.submittedAt;
  const gate = !!a.lockedOut && !closed && !finished;
  const chromebook = gate && /\bCrOS\b/.test((await headers()).get("user-agent") || "");
  const mine = grades.find((g) => g.studentId === me.id) || null;
  const shown = a.gradesReleased ? mine : null;
  // The teacher's comments on this student's writing: released with the grade (the query is the rule).
  const notes = a.kind === "online" && !gate ? (await releasedComments(c, course.id, me.id, a.id)).get(a.id) ?? [] : [];
  const noted = notes.length ? (await textOf(c, a, me.id)).text : null;
  const notedFiles = notes.some((n) => n.pin) ? await filesOf(c, a, me.id) : [];
  // A parts rubric not every part of which is scored yet: the card says so (there is no score until it is).
  const partial = !!shown?.parts && isParts(a.rubric) && (() => { const p = partsScore(a.rubric!, shown.parts); return p.score !== null && !p.complete; })();
  // The late penalty the gradebook takes, shown as given score, penalty and the score that counts.
  const penalty = shown && shown.score !== null ? (await assignmentPenalties(c, a, [shown])).byStudent.get(me.id)?.penalty ?? null : null;
  const taken = penalty && penalty.points > 0 ? penalty : null;
  const locked = !!mine && (mine.score !== null || mine.flag === "exempt");
  // A standards course: the standards this measures, with the student's level once released.
  const aligned = grading.mode === "standards" ? alignedStandards(a) : [];
  const levelsView: StandardsView | null = aligned.length ? {
    settings: grading.settings,
    list: allStandards.filter((s) => aligned.includes(s.id))
      .map((s) => ({ id: s.id, code: s.code, description: s.description, level: shown?.flag === "exempt" ? null : shown?.levels?.[s.id] ?? null })),
  } : null;

  // Where the work is (Phase 4d, canvas NewHandIn): Not started → Working on it → Handed in → Graded.
  const status = workStatus(a, submission, shown ?? undefined);
  const step = handInStep(status);
  const kindWord = a.kind === "quiz" ? d.hiQuiz : a.kind === "offline" ? d.hiPaper : d.hiAssignment;

  return (
    <>
      <TopBar crumbs={crumbs} below={below} />
      <main className="page stack hi-page">
        <div className="hi-head">
          <div className="grow">
            <p className="label" style={{ margin: 0 }}>{kindWord} · {a.points} {d.pts}</p>
            <h1>{a.title}</h1>
          </div>
          <div className="hi-chips">
            <span className="chip hi-due">{a.dueAt ? <>{d.due} <When iso={a.dueAt} lang={L} /></> : d.noDue}</span>
            <WorkChip item={{ status, late: isLate(a, submission) || shown?.flag === "late", score: null, points: a.points, lateTaken: null } as unknown as WorkItem} d={d} />
          </div>
        </div>
        {a.kind !== "offline" && !toolLink && (
          <ol className="hi-steps" aria-label={d.hiWhere}>
            {[d.notStarted, d.workingOn, d.handedIn, d.graded].map((w, k) => (
              <li key={k} className={k < step ? "is-done" : k === step ? "is-now" : undefined} aria-current={k === step ? "step" : undefined}>
                <span className="hi-step-dot" aria-hidden="true">{k < step ? "✓" : k + 1}</span>{w}
              </li>
            ))}
          </ol>
        )}
        {!a.instructions && <ReadAloud text={a.title} d={d} />}
        {a.closesAt && (closed
          ? <p className="notice" role="status" style={{ margin: 0 }}><b>{d.lockClosedAt}</b> <When iso={a.closesAt} lang={L} /> {d.lockStudentClosed}</p>
          : <p className="muted" style={{ margin: 0, fontSize: 14 }}>{d.lockClosesAt} <When iso={a.closesAt} lang={L} /></p>)}

        <div className={`hi-cols${quizView ? " is-quiz" : ""}`}>
        <div className="hi-left stack">
        {a.instructions && !gate && (
          <section className="card stack" style={{ gap: 8 }}>
            <h2 className="hi-h2">{d.hiWhatToDo}</h2>
            <ReadAloud text={`${a.title}.\n${a.instructions}`} d={d} />
            <Instructions text={a.instructions} doc={a.instructionsDoc} d={d} L={L} />
          </section>
        )}

        {a.rubric && (
          <details className="card hi-rubric" open={!!(shown?.rubric || shown?.parts)}>
            <summary><span className="gr-chev" aria-hidden="true" /><span className="grow hi-h2" id="rubric-title">{shown?.rubric || shown?.parts ? d.rubricYours : d.rubricHowGraded}</span></summary>
            <RubricView rubric={a.rubric} selection={shown?.rubric ?? null} marks={shown?.parts ?? null} d={d} />
          </details>
        )}

        </div>
        <div className="hi-right stack">
        {levelsView && <section className="card"><StandardsList view={levelsView} d={d} id="a-standards" /></section>}
        {shown && (shown.score !== null || shown.flag || shown.comment || partial) && (
          <section className="card" aria-labelledby="your-grade">
            <p className="label" id="your-grade">{d.yourGrade}</p>
            <p style={{ fontFamily: "var(--display)", fontSize: 30, fontWeight: 800, margin: "6px 0 0" }}>
              {shown.flag === "exempt" ? d.exempt
                : shown.score !== null ? `${taken ? finalScore(shown.score, taken) : shown.score} / ${a.points}`
                : shown.flag === "missing" ? d.missing : ""}
              {shown.flag === "late" && <span className="chip chip-late" style={{ marginLeft: 10, verticalAlign: "middle" }}>{d.late}</span>}
              {partial && <span className="chip" style={{ marginLeft: shown.score !== null ? 10 : 0, verticalAlign: "middle" }}>{d.gradeIncomplete}</span>}
            </p>
            {taken && shown.score !== null && (
              <p className="muted" style={{ margin: "4px 0 0", fontSize: 14 }}>
                {d.rawScore} {shown.score} · {d.latePenalty} −{taken.percent}% ({d.schoolDaysLate}: {taken.days}) · {d.countsAs} {finalScore(shown.score, taken)}
              </p>
            )}
            {shown.comment && (
              <div style={{ marginTop: 10 }}>
                <p className="label">{d.teacherComment}</p>
                <p style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}>{shown.comment}</p>
              </div>
            )}
          </section>
        )}

        {notes.length > 0 && <CommentedWork text={noted} files={notedFiles} notes={notes} d={d} />}

        <section className="hi-work stack" aria-label={d.hiYourWork}>
        {gate && <LockdownGate assignmentId={a.id} chromebook={chromebook} kioskReady={kioskReady()} d={d} />}
        {gate && !quizView
            ? null
            : quizView
            ? <QuizTaker assignmentId={a.id} initial={quizView} points={a.points} d={d} closed={closed} resultsOnly={gate} />
            : a.kind === "online" && group
            ? <section className="card"><GroupWorkEditor assignmentId={a.id} initial={group} myId={me.id} locked={locked || closed} d={d} text={text} files={files} /></section>
            : a.kind === "online"
            ? <section className="card"><SubmissionEditor assignmentId={a.id} initial={submission} locked={locked || closed} d={d} text={text} files={files} /></section>
            : toolLink
            ? <section className="card stack" style={{ gap: 8 }}><p style={{ margin: 0 }}>{d.toolStudentHint}</p>
                <div><a className="btn btn-primary" href={`/lti/tool/launch?link=${toolLink.id}&target=window`} target="_blank" rel="noopener">{d.toolOpen} ↗</a></div></section>
            : <>
                {group && (
                  <section className="card">
                    <p className="label" style={{ margin: 0 }}>{d.gaYourGroup}: {group.group.name}</p>
                    <p className="muted" style={{ margin: "2px 0 0", fontSize: 14 }}>{group.group.members.map((m) => m.name).join(", ")}</p>
                  </section>
                )}
                <p className="notice">{d.paperAssignment}</p>
              </>}
        </section>
        </div>
        </div>
      </main>
    </>
  );
}
