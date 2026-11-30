import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMe, myChildren } from "@/lib/auth";
import { lang } from "@/lib/access";
import { messagesMe, type MessagesMe } from "@/lib/message-access";
import { canRead, canSend, canWriteOffice, pickGroups, clockText, DEFAULT_HOURS, type MessageHours } from "@/lib/message-rules";
import {
  inbox, loadConv, shapeOf, messagesOf, markRead, hoursOf, hoursFor, officeCounts, viewsOf, reviewList, flaggedWaiting, openedRecently, isId,
  type InboxItem, type ConvPerson, type Conv, type Claim,
} from "@/lib/messages";
import {
  convTitle, convTag, matchesFilter, asFilter, withDays, relDay, readUpTo, snippet, isOfficeSide, othersOf, dayOf, type Filter, type Tag,
} from "@/lib/messages-view";
import { todayIn } from "@/lib/planner";
import { dict, type Dict, type Lang } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { PickerFilter, ThreadLive } from "@/components/MessagesClient";
import { startMessage, sendMessage, officeAction, flagConversation, reviewAction, saveMessageHours } from "./actions";

export const dynamic = "force-dynamic";

const TZ = "America/New_York";

type SP = { c?: string; new?: string; to?: string; who?: string; kid?: string; q?: string; review?: string; err?: string; flagged?: string; saved?: string };

/**
 * Messages (redesign Phase 5; canvas NewTeacherMessages, NewStudentMessages,
 * NewParentMessages, NewAdminMessages, NewPhone*). One page: the list of
 * conversations, the open one, and a side panel. Who may message whom is
 * Signify ID's answer, asked live (message-rules.ts, roster.contactsFor);
 * the school keeps every message (migration 046). School admins also review
 * any conversation through a logged gate (`?review=1`).
 */
export default async function MessagesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireMe();
  const m = (await messagesMe())!;
  const sp = await searchParams;
  const L = await lang();
  const d = dict(L);
  const today = todayIn(TZ);
  const me = m.me.id;
  const review = sp.review === "1" && m.admin;
  const filter = asFilter(sp.who);
  const children = m.contacts.kind === "parent" ? (await myChildren()).children : [];
  const kid = children.some((k) => k.id === sp.kid) ? sp.kid! : null;


  // The open conversation: one of mine, an office one (office team), or (review) any, behind the gate.
  let open: { conv: Conv; people: ConvPerson[]; claim: Claim } | null = null;
  let reviewing = false;
  if (isId(sp.c)) {
    open = await loadConv(m.me.tenantId, sp.c);
    if (!open) notFound();
    const mayRead = canRead(m.contacts, me, shapeOf(open.conv, open.people))
      || open.people.some((p) => p.userId === me && p.kind !== "office");
    if (!mayRead) {
      if (!m.admin) notFound();
      reviewing = true;
    }
  }
  // Read before the list and the top bar's count are drawn, so neither still says "new".
  if (open && !reviewing) await markRead(m.v, open.conv.id, isOfficeSide(open, me));
  const newOpen = !open && (sp.new === "1" || sp.new === "office");
  const items = await inbox(m.v, { officeTeam: m.officeTeam, q: sp.q });
  const shown = items.filter((i) => matchesFilter(i, me, filter, kid));
  const listHidden = !!open || newOpen; // on phones the list steps aside

  const q = (o: Partial<SP>) => {
    const p = new URLSearchParams();
    const all = { who: filter === "all" ? undefined : filter, kid: kid ?? undefined, q: sp.q, review: review ? "1" : undefined, ...o };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, String(v));
    const s = p.toString();
    return `/messages${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <TopBar />
      <main className="page page-wide msg-page" data-open={listHidden ? "thread" : "list"}>
        {!m.ok && <p className="notice notice-bad" role="alert">{d.msgIdFailed}</p>}
        {sp.err && <p className="notice notice-bad" role="alert">{errText(d, sp.err)}</p>}
        <div className="msg-grid">
          <aside className="msg-list card" aria-label={d.msgConversations}>
            <div className="msg-list-head">
              <div className="msg-list-title">
                <h1>{d.navMessages}</h1>
                {m.contacts.kind !== "none" && <Link className="btn btn-dark btn-sm" href={q({ new: "1", c: undefined, review: undefined })}>{d.msgNew}</Link>}
              </div>
              <form method="get" action="/messages" role="search">
                {filter !== "all" && <input type="hidden" name="who" value={filter} />}
                {kid && <input type="hidden" name="kid" value={kid} />}
                <label htmlFor="msg-q" className="sr-only">{d.msgSearch}</label>
                <input id="msg-q" type="search" name="q" defaultValue={sp.q || ""} placeholder={d.msgSearch} className="msg-search" />
              </form>
              <Filters m={m} d={d} filter={filter} kid={kid} children={children} q={q} review={review} />
            </div>
            {review ? <ReviewList m={m} d={d} sp={sp} current={open?.conv.id} q={q} /> : (
              <ul className="msg-convs">
                {shown.map((i) => <ConvRow key={i.conv.id} i={i} me={me} d={d} L={L} today={today} staffView={m.contacts.kind === "staff"} current={open?.conv.id === i.conv.id} href={q({ c: i.conv.id })} />)}
                {!shown.length && <li className="msg-empty muted">{sp.q ? d.msgNoMatch : d.msgNone}</li>}
              </ul>
            )}
            <p className="msg-rules-note muted">{rulesNote(d, m)}</p>
          </aside>

          <section className="msg-thread card" aria-labelledby="msg-th">
            {open ? (
              <Thread m={m} d={d} L={L} today={today} open={open} reviewing={reviewing} sp={sp} q={q} />
            ) : newOpen ? (
              <NewMessage m={m} d={d} sp={sp} children={children} back={q({ new: undefined })} />
            ) : (
              <div className="msg-blank">
                <h2 id="msg-th">{review ? d.msgReviewTitle : d.msgPickOne}</h2>
                <p className="muted">{review ? d.msgReviewHint : d.msgKeptNote}</p>
              </div>
            )}
          </section>

          <aside className="msg-side" aria-label={d.msgAbout}>
            <Side m={m} d={d} L={L} open={open} reviewing={reviewing} today={today} sp={sp} review={review} q={q} />
          </aside>
        </div>
      </main>
    </>
  );
}

function errText(d: Dict, code: string): string {
  const map: Record<string, keyof Dict> = { id: "msgIdFailed", empty: "msgErrEmpty", notAllowed: "msgErrNotAllowed", nobody: "msgErrNobody", many: "msgErrMany", studentAlone: "msgErrStudentAlone", hours: "msgErrHours", officeAlone: "msgErrOfficeAlone" };
  return d[map[code] ?? "msgErrNotAllowed"];
}

function rulesNote(d: Dict, m: MessagesMe): string {
  if (m.contacts.kind === "student") return d.msgRulesStudent;
  if (m.contacts.kind === "parent") return d.msgRulesParent;
  return d.msgRulesStaff;
}

function Filters({ m, d, filter, kid, children, q, review }: { m: MessagesMe; d: Dict; filter: Filter; kid: string | null; children: { id: string; display_name: string }[]; q: (o: Partial<SP>) => string; review: boolean }) {
  if (m.contacts.kind === "parent" && children.length > 1) {
    return (
      <div className="msg-chips" role="group" aria-label={d.msgShowAbout}>
        <Link className="msg-chip" aria-current={!kid ? "true" : undefined} href={q({ kid: undefined })}>{d.msgAll}</Link>
        {children.map((k) => <Link key={k.id} className="msg-chip" aria-current={kid === k.id ? "true" : undefined} href={q({ kid: k.id })}>{k.display_name}</Link>)}
      </div>
    );
  }
  if (m.contacts.kind !== "staff") return null;
  const tabs: [Filter, string][] = [["all", d.msgAll], ["student", d.msgStudents], ["parent", d.msgParents], ["staff", d.msgStaff]];
  if (m.officeTeam) tabs.push(["office", d.msgOffice]);
  return (
    <>
      <div className="msg-seg" role="group" aria-label={d.msgShowWith}>
        {tabs.map(([f, label]) => <Link key={f} className="msg-seg-btn" aria-current={!review && filter === f ? "true" : undefined} href={q({ who: f === "all" ? undefined : f, review: undefined, c: undefined })}>{label}</Link>)}
      </div>
      {m.admin && <AdminReviewLink d={d} q={q} review={review} />}
    </>
  );
}

async function AdminReviewLink({ d, q, review }: { d: Dict; q: (o: Partial<SP>) => string; review: boolean }) {
  const me = await requireMe();
  const n = await flaggedWaiting(me.tenantId);
  return (
    <Link className={`msg-review-link${n ? " has-flags" : ""}`} aria-current={review ? "true" : undefined} href={review ? q({ review: undefined, c: undefined }) : q({ review: "1", c: undefined, who: undefined })}>
      <span className="msg-flag-mark" aria-hidden="true" />
      {n ? d.msgFlaggedN.replace("{n}", String(n)) : d.msgReviewAll}
    </Link>
  );
}

function Initial({ name, tag }: { name: string; tag: Tag | "me" }) {
  return <span className={`msg-av msg-av-${tag}`} aria-hidden="true">{(name.trim()[0] || "?").toUpperCase()}</span>;
}

function whenText(at: string, L: Lang, today: string): string {
  const day = dayOf(at, TZ);
  if (day === today) return new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(at));
  return new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { timeZone: TZ, month: "short", day: "numeric" }).format(new Date(at));
}

const TAG_WORD: Record<Tag, keyof Dict> = { student: "msgTagStudent", parent: "msgTagParent", staff: "msgTagStaff", office: "msgTagOffice", flagged: "msgTagFlagged" };

function ConvRow({ i, me, d, L, today, staffView, current, href }: { i: InboxItem; me: string; d: Dict; L: Lang; today: string; staffView: boolean; current: boolean; href: string }) {
  const title = convTitle(i, me, d.msgSchoolOffice);
  const tag = convTag(i, me);
  const last = i.last ? `${i.last.senderId === me ? `${d.msgYou}: ` : ""}${snippet(i.last.body)}` : "";
  const officeSide = isOfficeSide(i, me);
  const claimText = officeSide ? claimLabel(d, i.claim, me) : null;
  return (
    <li>
      <Link href={href} className={`msg-conv${i.unread ? " is-unread" : ""}`} aria-current={current ? "page" : undefined}>
        <Initial name={title} tag={i.conv.kind === "office" && !officeSide ? "office" : tag} />
        <span className="msg-conv-main">
          <span className="msg-conv-top"><b className="msg-conv-who">{title}</b>{i.last && <span className="msg-when">{whenText(i.last.createdAt, L, today)}</span>}</span>
          <span className="msg-conv-about">
            {staffView && <span className={`msg-tag msg-tag-${tag}`}>{d[TAG_WORD[tag]]}</span>}
            {i.conv.aboutStudentName ? d.msgAboutName.replace("{name}", i.conv.aboutStudentName) : ""}
          </span>
          <span className="msg-conv-last">{last}</span>
          {claimText && <span className={`msg-claim-chip${i.claim?.claimedBy || i.claim?.doneAt ? "" : " is-open"}`}>{claimText}</span>}
        </span>
        {i.unread && <span className="msg-unread-dot"><span className="sr-only">{d.msgUnread}</span></span>}
      </Link>
    </li>
  );
}

function claimLabel(d: Dict, c: Claim, me: string): string {
  if (c?.doneAt) return d.msgDone;
  if (!c?.claimedBy) return d.msgNobodyYet;
  if (c.claimedBy === me) return d.msgYouHaveIt;
  return (c.how === "assigned" ? d.msgAssignedTo : d.msgClaimedBy).replace("{name}", c.claimedName || "");
}

async function ReviewList({ m, d, sp, current, q }: { m: MessagesMe; d: Dict; sp: SP; current?: string; q: (o: Partial<SP>) => string }) {
  const rows = await reviewList(m.me.tenantId, { q: sp.q, flagged: sp.who === "flagged" });
  return (
    <>
      <div className="msg-seg" role="group" aria-label={d.msgShowWith}>
        <Link className="msg-seg-btn" aria-current={sp.who !== "flagged" ? "true" : undefined} href={q({ who: undefined, c: undefined })}>{d.msgAll}</Link>
        <Link className="msg-seg-btn" aria-current={sp.who === "flagged" ? "true" : undefined} href={q({ who: "flagged", c: undefined })}>{d.msgTagFlagged}</Link>
      </div>
      <ul className="msg-convs">
        {rows.map((r) => {
          const names = r.people.filter((p) => p.kind !== "office").map((p) => p.name).join(", ") || d.msgSchoolOffice;
          const waiting = !!r.conv.flaggedAt && !r.conv.flagReviewedAt;
          return (
            <li key={r.conv.id}>
              <Link className="msg-conv" href={q({ c: r.conv.id })} aria-current={current === r.conv.id ? "page" : undefined}>
                <Initial name={names} tag={waiting ? "flagged" : r.conv.kind === "office" ? "office" : "staff"} />
                <span className="msg-conv-main">
                  <span className="msg-conv-top"><b className="msg-conv-who">{names}</b></span>
                  <span className="msg-conv-about">
                    {r.conv.kind === "office" && <span className="msg-tag msg-tag-office">{d.msgTagOffice}</span>}
                    {r.conv.flaggedAt && <span className={`msg-tag msg-tag-flagged`}>{waiting ? d.msgNeedsReview : d.msgReviewed}</span>}
                    {r.conv.aboutStudentName ? d.msgAboutName.replace("{name}", r.conv.aboutStudentName) : ""}
                  </span>
                  <span className="msg-conv-last muted">{(r.count === 1 ? d.msgCountSince1 : d.msgCountSince).replace("{n}", String(r.count)).replace("{day}", dayOf(r.conv.createdAt, TZ))}</span>
                </span>
              </Link>
            </li>
          );
        })}
        {!rows.length && <li className="msg-empty muted">{d.msgNoMatch}</li>}
      </ul>
    </>
  );
}

async function Thread({ m, d, L, today, open, reviewing, sp, q }: { m: MessagesMe; d: Dict; L: Lang; today: string; open: { conv: Conv; people: ConvPerson[]; claim: Claim }; reviewing: boolean; sp: SP; q: (o: Partial<SP>) => string }) {
  const me = m.me.id;
  const { conv, people } = open;
  const item = { conv, people };
  const officeSide = isOfficeSide(item, me);
  const title = reviewing ? people.filter((p) => p.kind !== "office").map((p) => p.name).join(", ") : convTitle(item, me, d.msgSchoolOffice);
  const others = othersOf(item, me);
  const back = <Link className="msg-back" href={q({ c: undefined })}>{d.msgBackToAll}</Link>;

  // The review gate: an admin not in it sees nothing until they open it, and every opening is logged.
  if (reviewing && !(await openedRecently(m.v, conv.id))) {
    return (
      <>
        {back}
        <div className="msg-thread-head"><Initial name={title} tag="flagged" /><div><h2 id="msg-th">{title}</h2><span className="muted">{conv.kind === "office" ? d.msgToOffice : [...new Set(people.filter((p) => p.kind !== "office").map((p) => kindWord(d, p.kind)))].join(", ")}</span></div></div>
        <div className="msg-gate">
          <h3>{d.msgGateTitle}</h3>
          <p>{d.msgGateText.replace("{names}", title)}</p>
          <form action={reviewAction}><input type="hidden" name="c" value={conv.id} /><button className="btn btn-dark">{d.msgOpenToReview}</button></form>
        </div>
      </>
    );
  }

  const msgs = await messagesOf(m.me.tenantId, conv.id);
  const readId = readUpTo(msgs, people, me);
  const mayReply = !reviewing && canSend(m.contacts, me, shapeOf(conv, people));
  const student = others.find((p) => p.kind === "student");
  const parentsOfStudent = student && m.contacts.kind === "staff" ? m.contacts.parents.filter((p) => p.children.some((k) => k.id === student.userId)) : [];

  // The note under the reply box: the staff member's message hours (to a student or parent), or how office replies go.
  const staffOther = others.find((p) => p.kind === "staff");
  const hours = staffOther && m.contacts.kind !== "staff" ? (await hoursOf(m.me.tenantId, [staffOther.userId])).get(staffOther.userId) ?? DEFAULT_HOURS : null;
  const sub = reviewing ? (conv.kind === "office" ? d.msgToOffice : d.msgNotIn)
    : conv.kind === "office" ? (officeSide ? d.msgOfficeSub : d.msgToOffice)
    : m.contacts.kind !== "staff" && others.length === 1 && m.contacts.teachers.some((t) => t.id === others[0].userId)
      ? [d.msgTeacherOf.replace("{classes}", [...new Set(m.contacts.teachers.find((t) => t.id === others[0].userId)!.classes.map((k) => k.name))].join(", ")), conv.aboutStudentName ? d.msgAboutName.replace("{name}", conv.aboutStudentName) : ""].filter(Boolean).join(" · ")
    : [others.map((p) => kindWord(d, p.kind)).filter((x, i, a) => a.indexOf(x) === i).join(", "), conv.aboutStudentName ? d.msgAboutName.replace("{name}", conv.aboutStudentName) : ""].filter(Boolean).join(" · ");

  return (
    <>
      {back}
      <div className="msg-thread-head">
        <Initial name={title} tag={conv.kind === "office" && !officeSide ? "office" : convTag(item, me)} />
        <div className="msg-thread-who"><h2 id="msg-th">{title}</h2><span className="muted">{sub}</span></div>
      </div>
      {officeSide && !reviewing && <ClaimBar m={m} d={d} conv={conv} claim={open.claim} />}
      {conv.flaggedAt && (
        <p className="msg-flag-bar" role="status">
          <b>{conv.flagReviewedAt ? d.msgFlagReviewed.replace("{name}", conv.flagReviewedName || "") : d.msgFlagWaiting}</b>{" "}
          {d.msgFlaggedBy.replace("{name}", conv.flaggedByName || "").replace("{reason}", conv.flagReason || "—")}
        </p>
      )}
      {sp.flagged === "1" && <p className="notice" role="status">{d.msgFlagSent}</p>}
      <div className="msg-log" role="log" aria-label={d.msgWith.replace("{name}", title)} id="msg-log">
        {withDays(msgs, TZ).map((x) => "day" in x ? (
          <p key={`d${x.day}`} className="msg-day">{dayWord(d, L, x.day, today)}</p>
        ) : (
          <Bubble key={x.msg.id} msg={x.msg} mine={x.msg.senderId === me && !reviewing} read={x.msg.id === readId} d={d} L={L} />
        ))}
        {!msgs.length && <p className="msg-day">{d.msgStartOf}</p>}
      </div>
      <ThreadLive />
      {mayReply ? (
        <form action={sendMessage} className="msg-compose">
          <input type="hidden" name="c" value={conv.id} />
          {parentsOfStudent.length > 0 && (
            <label className="msg-also"><input type="checkbox" name="alsoParents" value="1" /> {d.msgAlsoParents.replace("{name}", student!.name).replace("{n}", String(parentsOfStudent.length))}</label>
          )}
          <label htmlFor="msg-reply" className="sr-only">{d.msgWriteTo.replace("{name}", title)}</label>
          <div className="msg-compose-row">
            <textarea id="msg-reply" name="body" rows={2} maxLength={4000} required placeholder={d.msgWritePlaceholder.replace("{name}", title)} />
            <button className="btn btn-primary">{d.msgSend}</button>
          </div>
          <p className="msg-note muted">
            {officeSide ? d.msgOfficeReplyNote.replace("{name}", m.me.name)
              : hours && staffOther ? hoursNote(d, L, staffOther.name, hours) : d.msgKeptNote}
          </p>
        </form>
      ) : reviewing ? (
        <ReviewActions d={d} conv={conv} />
      ) : (
        <p className="msg-note msg-cannot muted">{d.msgCannotReply}</p>
      )}
      {!reviewing && (
        <details className="msg-report">
          <summary>{conv.flaggedAt && !conv.flagReviewedAt ? d.msgAlreadyFlagged : d.msgReport}</summary>
          <form action={flagConversation} className="msg-report-form">
            <input type="hidden" name="c" value={conv.id} />
            <label htmlFor="msg-reason">{d.msgReportWhy}</label>
            <input id="msg-reason" name="reason" maxLength={300} />
            <p className="muted">{d.msgReportHint}</p>
            <button className="btn btn-sm">{d.msgReportSend}</button>
          </form>
        </details>
      )}
    </>
  );
}

function ReviewActions({ d, conv }: { d: Dict; conv: Conv }) {
  return (
    <div className="msg-review-actions">
      {conv.flaggedAt && !conv.flagReviewedAt && (
        <form action={reviewAction}><input type="hidden" name="c" value={conv.id} /><input type="hidden" name="op" value="reviewed" /><button className="btn btn-dark">{d.msgMarkReviewed}</button></form>
      )}
      <p className="muted">{d.msgReviewReadOnly}</p>
    </div>
  );
}

function kindWord(d: Dict, k: ConvPerson["kind"]): string {
  return k === "student" ? d.msgTagStudent : k === "parent" ? d.msgTagParent : k === "office" ? d.msgTagOffice : d.msgTagStaff;
}

function dayWord(d: Dict, L: Lang, day: string, today: string): string {
  const r = relDay(day, today);
  if (r === "today") return d.msgToday;
  if (r === "yesterday") return d.msgYesterday;
  return new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${day}T12:00:00Z`));
}

function Bubble({ msg, mine, read, d, L }: { msg: { id: string; senderName: string; asOffice: boolean; body: string; createdAt: string }; mine: boolean; read: boolean; d: Dict; L: Lang }) {
  const time = new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(msg.createdAt));
  const who = mine ? d.msgYou : msg.asOffice ? d.msgForOffice.replace("{name}", msg.senderName) : msg.senderName;
  return (
    <div className={`msg-b ${mine ? "is-mine" : "is-theirs"}${msg.asOffice ? " is-office" : ""}`}>
      <div className="msg-b-text">{msg.body}</div>
      <span className="msg-b-meta">{who} · {time}{read ? ` · ${d.msgRead}` : ""}</span>
    </div>
  );
}

function hoursNote(d: Dict, L: Lang, name: string, h: MessageHours): string {
  const within = h.replyWithin === "same" ? d.msgWithinSame : h.replyWithin === "two" ? d.msgWithinTwo : d.msgWithinDay;
  const quiet = (h.quietWeekends ? d.msgQuietNoteWeekends : d.msgQuietNote).replace("{from}", clockText(h.quietFrom, L)).replace("{to}", clockText(h.quietTo, L));
  return `${d.msgRepliesWithin.replace("{name}", name).replace("{within}", within)} ${quiet}`;
}

function ClaimBar({ m, d, conv, claim }: { m: MessagesMe; d: Dict; conv: Conv; claim: Claim }) {
  const team = m.contacts.staff.filter((s) => s.office_team);
  const mine = claim?.claimedBy === m.me.id;
  return (
    <div className={`msg-claim${claim?.claimedBy || claim?.doneAt ? "" : " is-open"}`}>
      <span role="status" className="msg-claim-text"><b>{claimLabel(d, claim, m.me.id)}</b> <span className="muted">{claim?.claimedBy || claim?.doneAt ? "" : d.msgClaimHint}</span></span>
      <form action={officeAction} className="msg-claim-forms">
        <input type="hidden" name="c" value={conv.id} />
        {!mine && !claim?.doneAt && <button className="btn btn-sm btn-dark" name="op" value="claim">{d.msgClaim}</button>}
        {mine && !claim?.doneAt && <button className="btn btn-sm" name="op" value="release">{d.msgPutBack}</button>}
        {!claim?.doneAt ? <button className="btn btn-sm" name="op" value="done">{d.msgMarkDone}</button> : <button className="btn btn-sm" name="op" value="open">{d.msgOpenAgain}</button>}
      </form>
      {team.length > 0 && !claim?.doneAt && (
        <form action={officeAction} className="msg-assign">
          <input type="hidden" name="c" value={conv.id} />
          <input type="hidden" name="op" value="assign" />
          <label htmlFor="msg-assign" className="sr-only">{d.msgAssignTo}</label>
          <select id="msg-assign" name="to" defaultValue="">
            <option value="" disabled>{d.msgAssignTo}</option>
            {team.map((s) => <option key={s.id} value={s.id}>{s.display_name}{s.role_label ? ` · ${s.role_label}` : ""}</option>)}
          </select>
          <button className="btn btn-sm">{d.msgAssign}</button>
        </form>
      )}
    </div>
  );
}

function NewMessage({ m, d, sp, children, back }: { m: MessagesMe; d: Dict; sp: SP; children: { id: string; display_name: string }[]; back: string }) {
  const names = new Map(children.map((k) => [k.id, k.display_name]));
  const groups = pickGroups(m.contacts, names);
  const many = m.contacts.kind === "staff";
  const pre = sp.new === "office" ? "office" : sp.to || "";
  const office = canWriteOffice(m.contacts);
  const title = (g: (typeof groups)[number]) => g.titleWord === "pgTeachersOf" ? d.pgTeachersOf.replace("{name}", g.title || d.msgYourChild) : d[g.titleWord];
  return (
    <>
      <Link className="msg-back" href={back}>{d.msgBackToAll}</Link>
      <h2 id="msg-th" className="msg-new-title">{m.contacts.kind === "student" ? d.msgNewStudent : d.msgNewTitle}</h2>
      {!groups.length && !office ? (
        <p className="muted">{m.ok ? d.msgNobodyToMessage : d.msgIdFailed}</p>
      ) : (
        <form action={startMessage} className="msg-new">
          <fieldset className="msg-pick">
            <legend>{many ? d.msgPickPeople : d.msgPickOnePerson}</legend>
            <PickerFilter label={d.msgFilterPeople} />
            {groups.map((g) => (
              <div key={g.key} className="msg-pick-group" data-pick-group>
                <p className="msg-pick-title">{title(g)}</p>
                {g.people.map((p) => (
                  <label key={`${g.key}-${p.id}`} className="msg-pick-row" data-pick-name={`${p.name} ${p.sub}`.toLowerCase()}>
                    <input type={many ? "checkbox" : "radio"} name="to" value={p.id} defaultChecked={pre === p.id} />
                    <Initial name={p.name} tag={p.kind === "staff" ? "staff" : p.kind} />
                    <span><b>{p.name}</b>{p.sub && <span className="muted"> · {p.sub}</span>}</span>
                  </label>
                ))}
              </div>
            ))}
            {office && (
              <div className="msg-pick-group" data-pick-group>
                <p className="msg-pick-title">{d.msgSchool}</p>
                <label className="msg-pick-row" data-pick-name={d.msgSchoolOffice.toLowerCase()}>
                  <input type={many ? "checkbox" : "radio"} name="to" value="office" defaultChecked={pre === "office"} />
                  <Initial name="O" tag="office" />
                  <span><b>{d.msgSchoolOffice}</b><span className="muted"> · {d.msgOfficeWhat}</span></span>
                </label>
                {children.length > 0 && (
                  <div className="msg-about">
                    <label htmlFor="msg-about">{d.msgOfficeAbout}</label>
                    <select id="msg-about" name="about" defaultValue={sp.kid || ""}>
                      <option value="">{d.msgNoChild}</option>
                      {children.map((k) => <option key={k.id} value={k.id}>{k.display_name}</option>)}
                    </select>
                  </div>
                )}
              </div>
            )}
            {many && <p className="muted msg-pick-hint">{d.msgPickHintStaff}</p>}
            {m.contacts.kind === "student" && <p className="muted msg-pick-hint">{d.msgPickHintStudent}</p>}
          </fieldset>
          <label htmlFor="msg-body">{d.msgMessage}</label>
          <textarea id="msg-body" name="body" rows={5} maxLength={4000} required />
          <div className="msg-new-actions">
            <Link className="btn" href={back}>{d.cancel}</Link>
            <button className="btn btn-primary">{d.msgSend}</button>
          </div>
          <p className="muted msg-note">{d.msgKeptNote}</p>
        </form>
      )}
    </>
  );
}

async function Side({ m, d, L, open, reviewing, today, sp, review, q }: { m: MessagesMe; d: Dict; L: Lang; open: { conv: Conv; people: ConvPerson[]; claim: Claim } | null; reviewing: boolean; today: string; sp: SP; review: boolean; q: (o: Partial<SP>) => string }) {
  const me = m.me.id;
  const parts: React.ReactNode[] = [];
  if (open && (reviewing || (m.admin && open.conv.flaggedAt))) {
    const views = await viewsOf(m.me.tenantId, open.conv.id);
    parts.push(
      <section key="log" className="card msg-side-card" aria-labelledby="msg-vl">
        <h2 id="msg-vl" className="msg-side-h">{d.msgWhoViewed}</h2>
        <ol className="msg-views">
          {views.map((v, i) => <li key={i}><b>{v.viewerName}</b> <span className="muted">· {d[v.action === "opened" ? "msgViewOpened" : v.action === "flagged" ? "msgViewFlagged" : "msgViewReviewed"]} · {whenText(v.at, L, today)}</span></li>)}
          {!views.length && <li className="muted">{d.msgNoViews}</li>}
        </ol>
        <p className="muted msg-small">{d.msgViewsKept}</p>
      </section>,
      <section key="who" className="card msg-side-card">
        <h2 className="msg-side-h">{d.msgInThis}</h2>
        <ul className="msg-people">{open.people.map((p) => <li key={p.userId}><b>{p.name}</b> <span className="muted">· {kindWord(d, p.kind)}</span></li>)}</ul>
      </section>,
    );
  } else if (open && isOfficeSide(open, me)) {
    const c = await officeCounts(m.me.tenantId, today);
    parts.push(
      <section key="office" className="card msg-side-card" aria-labelledby="msg-ot">
        <h2 id="msg-ot" className="msg-side-h">{d.msgOfficeToday}</h2>
        <div className="msg-stats">
          <span><b>{c.open}</b>{d.msgNobodyYet}</span>
          <span><b>{c.taken}</b>{d.msgBeingHandled}</span>
          <span><b>{c.doneToday}</b>{d.msgDoneToday}</span>
        </div>
        <p className="muted msg-small">{d.msgOfficeSigned}</p>
      </section>,
    );
  } else if (open) {
    const student = othersOf(open, me).find((p) => p.kind === "student");
    if (student && m.contacts.kind === "staff") {
      const parents = m.contacts.parents.filter((p) => p.children.some((k) => k.id === student.userId));
      const classes = m.contacts.students.find((s) => s.id === student.userId)?.classes ?? [];
      parts.push(
        <section key="stu" className="card msg-side-card">
          <h2 className="msg-side-h">{student.name}</h2>
          {classes.length > 0 && <p className="muted msg-small">{classes.map((k) => k.name).join(", ")}</p>}
          <p className="msg-side-sub">{d.msgParentsOf}</p>
          <ul className="msg-people">
            {parents.map((p) => <li key={p.id}><b>{p.display_name}</b> <Link className="btn btn-sm" href={q({ c: undefined, new: "1", to: p.id })}>{d.msgMessageBtn}</Link></li>)}
            {!parents.length && <li className="muted">{d.msgNoParents}</li>}
          </ul>
        </section>,
      );
    }
  }
  if (m.contacts.kind === "staff" && !reviewing && !review) {
    const h = await hoursFor(m.me.tenantId, me);
    const backTo = open ? `/messages?c=${open.conv.id}` : "/messages";
    parts.push(
      <section key="hours" className="card msg-side-card" aria-labelledby="msg-hrs">
        <h2 id="msg-hrs" className="msg-side-h">{d.msgYourHours}</h2>
        {sp.saved === "hours" && <p className="notice" role="status">{d.saved}</p>}
        <form action={saveMessageHours} className="msg-hours">
          <input type="hidden" name="back" value={backTo} />
          <fieldset>
            <legend>{d.msgQuietHours}</legend>
            <div className="msg-hours-row">
              <label htmlFor="msg-qf" className="sr-only">{d.msgQuietFrom}</label>
              <input id="msg-qf" type="time" name="quietFrom" defaultValue={h.quietFrom} />
              <span>{d.msgTo}</span>
              <label htmlFor="msg-qt" className="sr-only">{d.msgQuietTo}</label>
              <input id="msg-qt" type="time" name="quietTo" defaultValue={h.quietTo} />
            </div>
            <label className="msg-check"><input type="checkbox" name="quietWeekends" value="1" defaultChecked={h.quietWeekends} /> {d.msgQuietWeekends}</label>
          </fieldset>
          <fieldset>
            <legend>{d.msgReplyWithin}</legend>
            <div className="msg-radios">
              {(["same", "day", "two"] as const).map((r) => (
                <label key={r} className="msg-radio"><input type="radio" name="replyWithin" value={r} defaultChecked={h.replyWithin === r} /> {d[r === "same" ? "msgWithinSameShort" : r === "two" ? "msgWithinTwo" : "msgWithinDay"]}</label>
              ))}
            </div>
          </fieldset>
          <button className="btn btn-sm">{d.save}</button>
          <p className="muted msg-small">{d.msgHoursHint}</p>
        </form>
      </section>,
    );
  }
  parts.push(
    <section key="rules" className="card msg-side-card" aria-labelledby="msg-rl">
      <h2 id="msg-rl" className="msg-side-h">{m.contacts.kind === "student" ? d.msgWhoYouCan : d.msgRulesTitle}</h2>
      {m.contacts.kind === "student" ? (
        <><p className="msg-small">{d.msgPickHintStudent}</p><p className="msg-small">{d.msgKeptNote}</p><p className="msg-small muted">{d.msgStudentHelp}</p></>
      ) : (
        <ul className="msg-rules">
          <li><span className="shape s-square" aria-hidden="true" /> {d.msgRuleStudents}</li>
          <li><span className="shape s-tri" aria-hidden="true" /> {d.msgRuleParents}</li>
          <li><span className="shape s-arch" aria-hidden="true" /> {d.msgRuleTeachers}</li>
          <li><span className="shape s-circle" aria-hidden="true" /> {d.msgRuleKept}</li>
        </ul>
      )}
    </section>,
  );
  return <>{parts}</>;
}
