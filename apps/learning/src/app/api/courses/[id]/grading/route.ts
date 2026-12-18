import { NextResponse } from "next/server";
import { academicAccess, ctx } from "@/lib/access";
import { saveCategories, setScale } from "@/lib/class-grading";
import { PeriodClosedError } from "@/lib/period-lock";
import { putOnPlan } from "@/lib/plan-request";

export const dynamic = "force-dynamic";

/**
 * The class's teacher changes how it is graded: { op: "plan", plan, picks, confirm },
 * { op: "categories", edits, added, removed } or { op: "scale", choice }.
 * class-grading.ts checks each against the school's policy.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await academicAccess((await params).id);
  if (!access) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (access.course.role !== "teacher") return NextResponse.json({ error: "Only the class's teacher can do this." }, { status: 403 });
  const text = await req.text();
  if (text.length > 60_000) return NextResponse.json({ error: "Too large." }, { status: 413 });
  let body: Record<string, unknown>;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "bad" }, { status: 400 }); }
  const who = { ...ctx(access.me), name: access.me.name }, id = access.course.id;
  if (body?.op === "plan") return NextResponse.json(await putOnPlan(who, [{ courseId: id, picks: body.picks }], String(body.plan ?? ""), body.confirm === true));
  if (body?.op !== "categories" && body?.op !== "scale") return NextResponse.json({ error: "bad" }, { status: 400 });
  try {
    const r = body.op === "categories" ? await saveCategories(who, id, body) : await setScale(who, id, body.choice ?? null);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch (e) {
    if (e instanceof PeriodClosedError) return NextResponse.json({ ok: false, reason: "closed", period: e.period }, { status: 409 });
    throw e;
  }
}
