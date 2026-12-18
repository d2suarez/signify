import { NextResponse } from "next/server";
import { readMe } from "@/lib/auth";
import { ctx, isPolicyManager } from "@/lib/access";
import { putOnPlan } from "@/lib/plan-request";

export const dynamic = "force-dynamic";

/** The school puts classes on a plan. Body: { plan, classes: [{ courseId, picks }], confirm }. Only this school's classes are ever found. */
export async function POST(req: Request) {
  const me = await readMe();
  if (!me) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!isPolicyManager(me)) return NextResponse.json({ error: "Only people who manage the school's grading policy can do this." }, { status: 403 });
  const body = await req.json().catch(() => null) as { plan?: unknown; classes?: unknown; confirm?: unknown } | null;
  if (!body || typeof body.plan !== "string" || !Array.isArray(body.classes)) return NextResponse.json({ error: "bad" }, { status: 400 });
  const list = (body.classes as Record<string, unknown>[]).map((c) => ({ courseId: String(c?.courseId ?? ""), picks: c?.picks }));
  return NextResponse.json(await putOnPlan({ ...ctx(me), name: me.name, bySchool: true }, list, body.plan, body.confirm === true));
}
