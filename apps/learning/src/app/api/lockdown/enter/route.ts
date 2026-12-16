import { NextResponse } from "next/server";
import { enterSeb, enterUrl } from "@/lib/lockdown";
import { passResponse, smallJson } from "@/lib/lockdown-http";
import { ourOrigin } from "@/lib/lti-http";

export const dynamic = "force-dynamic";

/** Safe Exam Browser shows it runs Learning's settings. Body: { t, key } (key from SEB's JavaScript API, if it has one). */
export async function POST(req: Request) {
  const body = await smallJson(req, 4000);
  const t = String(body.t || "");
  if (!/^[\w-]{20,64}$/.test(t)) return NextResponse.json({ error: "gone" }, { status: 404 });
  const origin = ourOrigin(req.headers);
  const r = await enterSeb(t, [
    { url: enterUrl(origin, t), key: body.key },
    { url: `${origin}/api/lockdown/enter`, key: req.headers.get("x-safeexambrowser-configkeyhash") },
  ]);
  if (!r.ok) return NextResponse.json({ error: r.reason }, { status: r.reason === "gone" ? 404 : 403 });
  return passResponse(req, origin, r.pass);
}
