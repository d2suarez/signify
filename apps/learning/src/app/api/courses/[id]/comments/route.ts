import { NextResponse } from "next/server";
import { academicAccess, ctx } from "@/lib/access";
import { listComments, saveComment, touchComment } from "@/lib/comment-bank";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** The teacher asking, or null: the class only shows that they teach; the bank is their own in every class. */
async function teacher(params: Params["params"]) {
  const access = await academicAccess((await params).id);
  return access && access.course.role === "teacher" ? ctx(access.me) : null;
}
const notFound = () => NextResponse.json({ error: "Not found." }, { status: 404 });
async function bodyOf(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > 20_000) return null;
  try { const b = JSON.parse(text); return b && typeof b === "object" ? b : null; } catch { return null; }
}

export async function GET(_req: Request, { params }: Params) {
  const c = await teacher(params);
  if (!c) return notFound();
  return NextResponse.json({ comments: await listComments(c) }, { headers: { "Cache-Control": "no-store" } });
}

/** Keeps a comment. Body: { body }. */
export async function POST(req: Request, { params }: Params) {
  const c = await teacher(params);
  if (!c) return notFound();
  const r = await saveComment(c, (await bodyOf(req))?.body);
  return r.ok ? NextResponse.json({ saved: r.saved }, { status: 201 }) : NextResponse.json({ error: r.reason }, { status: 400 });
}

/** Body: { id, action: "used" | "delete" }. */
export async function PUT(req: Request, { params }: Params) {
  const c = await teacher(params);
  if (!c) return notFound();
  const b = await bodyOf(req);
  if (b?.action !== "used" && b?.action !== "delete") return NextResponse.json({ error: "bad" }, { status: 400 });
  return (await touchComment(c, String(b.id ?? ""), b.action)) ? NextResponse.json({ ok: true }) : notFound();
}
