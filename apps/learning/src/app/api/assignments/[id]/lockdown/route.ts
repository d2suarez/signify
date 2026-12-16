import { NextResponse } from "next/server";
import { assignmentAccess, ctx, studentsOf } from "@/lib/access";
import { myClasses } from "@/lib/auth";
import { actorOf, audit } from "@/lib/audit";
import { isClosed } from "@/lib/assignments";
import { createLaunch, locksDown, setException, setLockdown } from "@/lib/lockdown";
import { smallJson } from "@/lib/lockdown-http";
import { ourOrigin } from "@/lib/lti-http";
import { kioskReady } from "@/lib/verified-access";

export const dynamic = "force-dynamic";

const missing = () => NextResponse.json({ error: "Not found." }, { status: 404 });

/**
 * The teacher's side (lockdown.ts). Body:
 *   { on: boolean }                     students need the locked browser, or not
 *   { student: id, allowed: boolean }   let one student in without it, or not any more
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await assignmentAccess(id);
  if (!access || access.course.role !== "teacher") return missing();
  const a = access.assignment;
  const c = ctx(access.me);
  const body = await smallJson(req, 2000);
  const about = { title: a.title, course: access.course.name };

  if (typeof body.on === "boolean") {
    const r = await setLockdown(c, a.id, body.on);
    if (!r) return missing();
    if (r.on !== a.lockdown) await audit(actorOf(access.me), r.on ? "lockdown.on" : "lockdown.off", { type: "assignment", id: a.id }, about);
    return NextResponse.json(r);
  }
  if (typeof body.student === "string" && typeof body.allowed === "boolean") {
    const { ok, students } = await studentsOf(access);
    if (!ok) return NextResponse.json({ error: "roster" }, { status: 503 });
    const who = students.find((s) => s.id === body.student);
    if (!who || !(await setException(c, a.id, who.id, new Set(students.map((s) => s.id)), body.allowed))) return missing();
    await audit(actorOf(access.me), body.allowed ? "lockdown.allow" : "lockdown.require", { type: "assignment", id: a.id }, { ...about, student: who.name });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "That wasn't a request." }, { status: 400 });
}

/** A student asks for the way in. Body: { kind: "seb" | "kiosk" }. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await assignmentAccess(id);
  if (!access || access.course.role !== "student") return missing();
  const { me, course, assignment: a } = access;
  if (!locksDown(a) || me.lockdown) return missing();
  if (isClosed(a)) return NextResponse.json({ error: "closed" }, { status: 409 });
  const kind = (await smallJson(req, 2000)).kind === "kiosk" ? "kiosk" : "seb";
  if (kind === "kiosk" && !kioskReady()) return NextResponse.json({ error: "kiosk-off" }, { status: 503 });
  // The class exactly as Signify ID says now: the only one the pass will hold.
  const cls = (await myClasses()).classes.find((k) => k.id === course.idClassId);
  if (!cls) return missing();
  const { secret, minutes } = await createLaunch(ctx(me), a, kind, {
    // Only what readMe (auth.ts) needs, so the pass fits in a cookie.
    user: {
      id: me.id, email: me.email, name: me.name, role: me.role, tenantId: me.tenantId, tenantName: me.tenantName,
      tenantAffiliations: me.tenantAffiliations, isMinor: me.isMinor, ...(me.dev ? { sessionId: "dev-session" } : {}),
    },
    class: {
      id: cls.id, name: cls.name, subject: cls.subject ?? null, role: cls.role ?? null,
      grade_levels: cls.grade_levels ?? null, school_year: cls.school_year ?? null,
    },
  });
  if (kind === "kiosk") return NextResponse.json({ code: secret, minutes });
  const file = `${ourOrigin(req.headers)}/lockdown/seb/${secret}`;
  return NextResponse.json({ open: file.replace(/^http/, "seb"), file, minutes });
}
