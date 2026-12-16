import { NextResponse } from "next/server";
import { cleanCode, enterKiosk, kioskCodeOk } from "@/lib/lockdown";
import { passResponse, smallJson } from "@/lib/lockdown-http";
import { ourOrigin } from "@/lib/lti-http";
import { extensionId, isKiosk, kioskChallenge, kioskReady } from "@/lib/verified-access";

export const dynamic = "force-dynamic";

/**
 * The Chromebook exam app, in two steps:
 *   { code }            → { challenge, extension }: the code is good; have the Chromebook sign this
 *   { code, response }  → the pass, once Google says it was signed in a kiosk
 */
export async function POST(req: Request) {
  if (!kioskReady()) return NextResponse.json({ error: "kiosk-off" }, { status: 503 });
  const body = await smallJson(req, 60_000);
  const code = cleanCode(body.code);
  if (!code || !(await kioskCodeOk(code))) return NextResponse.json({ error: "gone" }, { status: 404 });
  if (body.response === undefined) {
    const challenge = await kioskChallenge();
    if (!challenge) return NextResponse.json({ error: "failed" }, { status: 502 });
    return NextResponse.json({ challenge, extension: extensionId() }, { headers: { "Cache-Control": "no-store" } });
  }
  const seen = await isKiosk(body.response);
  if (seen === "failed") return NextResponse.json({ error: "failed" }, { status: 502 });
  if (seen === "no") return NextResponse.json({ error: "not-kiosk" }, { status: 403 });
  const pass = await enterKiosk(code);
  if (!pass) return NextResponse.json({ error: "gone" }, { status: 404 });
  return passResponse(req, ourOrigin(req.headers), pass);
}
