import { NextResponse } from "next/server";
import { assignmentAccess, ctx, studentsOf } from "@/lib/access";
import { addFileComment, addWorkComment, changeWorkComment } from "@/lib/work-comments";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** Comments on a student's written work: the class's teachers only (404 for anyone else). */
async function open(req: Request, params: Params["params"]) {
  const access = await assignmentAccess((await params).id);
  if (!access || access.course.role !== "teacher") return { no: NextResponse.json({ error: "Not found." }, { status: 404 }) };
  const text = await req.text();
  if (text.length <= 40_000) {
    try {
      const body = JSON.parse(text);
      if (body && typeof body === "object") return { access, body: body as Record<string, unknown> };
    } catch { /* answered below */ }
  }
  return { no: NextResponse.json({ error: "bad" }, { status: 400 }) };
}

/**
 * Body: { studentId, start, end, quote, body }, or { studentId, pin: { fileId, page, x, y }, body } on a file.
 * 409 "changed" when the page showed other words there, or a file that isn't the student's any more.
 */
export async function POST(req: Request, { params }: Params) {
  const o = await open(req, params);
  if (o.no) return o.no;
  const studentId = String(o.body.studentId ?? "");
  const { ok, students } = await studentsOf(o.access);
  if (!ok) return NextResponse.json({ error: "roster" }, { status: 503 });
  if (!students.some((s) => s.id === studentId)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const c = ctx(o.access.me), a = o.access.assignment;
  const r = o.body.pin
    ? await addFileComment(c, a, studentId, { pin: o.body.pin, body: o.body.body })
    : await addWorkComment(c, a, studentId, { start: o.body.start, end: o.body.end, quote: o.body.quote, body: o.body.body });
  return r.ok ? NextResponse.json({ comment: r.comment }, { status: 201 }) : NextResponse.json({ error: r.reason }, { status: r.reason === "changed" ? 409 : 400 });
}

/** Body: { id, body } to change its words, { id, remove: true } to delete it. */
export async function PUT(req: Request, { params }: Params) {
  const o = await open(req, params);
  if (o.no) return o.no;
  const r = await changeWorkComment(ctx(o.access.me), o.access.assignment.id, String(o.body.id ?? ""), o.body.remove === true ? null : o.body.body ?? "");
  if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return r.ok ? NextResponse.json({ comment: r.comment }) : NextResponse.json({ error: r.reason }, { status: 400 });
}
