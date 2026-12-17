import { NextResponse } from "next/server";
import { academicAccess, ctx } from "@/lib/access";
import { changeSavedRubric, takeRubric } from "@/lib/rubric-library";

export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string; rid: string }> };

/** A copy of a saved rubric for an assignment of this class: { rubric, dropped } (dropped = codes of standards this class doesn't have). */
export async function GET(_req: Request, { params }: P) {
  const { id, rid } = await params;
  const access = await academicAccess(id);
  if (!access || access.course.role !== "teacher") return NextResponse.json({ error: "Not found." }, { status: 404 });
  const got = await takeRubric(ctx(access.me), access.course.id, rid);
  return got ? NextResponse.json(got, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Not found." }, { status: 404 });
}

/** Body: { shared: boolean } or { archived: true }. The owner's own only. */
export async function PUT(req: Request, { params }: P) {
  const { id, rid } = await params;
  const access = await academicAccess(id);
  if (!access || access.course.role !== "teacher") return NextResponse.json({ error: "Not found." }, { status: 404 });
  let body: Record<string, unknown>;
  try { body = JSON.parse((await req.text()).slice(0, 2_000)); } catch { return NextResponse.json({ error: "bad" }, { status: 400 }); }
  const ok = await changeSavedRubric(ctx(access.me), rid, { shared: body?.shared, archived: body?.archived }, access.me.name);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found." }, { status: 404 });
}
