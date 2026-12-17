import { NextResponse } from "next/server";
import { academicAccess, ctx } from "@/lib/access";
import { listSavedRubrics, saveRubric } from "@/lib/rubric-library";

export const dynamic = "force-dynamic";

/** The rubric library, seen from a class: its teachers only (404 for anyone else, students and parents included). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await academicAccess((await params).id);
  if (!access || access.course.role !== "teacher") return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ rubrics: await listSavedRubrics(ctx(access.me)) }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Saves a rubric to the teacher's own library. Body: { title, rubric,
 * shared?, same? }. 409 "exists" when they have one of that name; sent
 * again with same: "replace" or "both".
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await academicAccess((await params).id);
  if (!access || access.course.role !== "teacher") return NextResponse.json({ error: "Not found." }, { status: 404 });
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 400_000) return NextResponse.json({ error: "large" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "bad" }, { status: 400 });
  }
  const r = await saveRubric(ctx(access.me), access.course.id, { title: body.title, rubric: body.rubric, shared: body.shared, same: body.same, ownerName: access.me.name });
  if (!r.ok) return NextResponse.json({ error: r.reason }, { status: r.reason === "exists" ? 409 : 400 });
  return NextResponse.json({ saved: r.saved }, { status: 201 });
}
