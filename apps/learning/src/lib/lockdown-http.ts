import "server-only";
import { NextResponse } from "next/server";
import { cookie, signPass, type Pass } from "../../lockdown-pass";

/** Hands the locked browser its pass, and says where to go. */
export function passResponse(req: Request, origin: string, pass: Pass): NextResponse {
  const res = NextResponse.json({ to: `/assignments/${pass.assignment}` }, { headers: { "Cache-Control": "no-store" } });
  res.headers.append("Set-Cookie", cookie(signPass(pass, req.headers.get("user-agent") || ""), origin.startsWith("https:")));
  return res;
}

/** A small JSON body; {} when it isn't one or is too long. */
export async function smallJson(req: Request, max: number): Promise<Record<string, unknown>> {
  try {
    const text = await req.text();
    const v = text.length <= max ? JSON.parse(text) : null;
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}
