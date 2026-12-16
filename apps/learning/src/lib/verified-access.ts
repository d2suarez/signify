import crypto from "node:crypto";

/**
 * Chromebooks: proof that a page runs in a managed Chromebook's kiosk, from
 * Google's Verified Access API
 * (developers.google.com/chrome/verified-access/kiosk-mode-detection).
 * Google makes a challenge (good for a minute), the companion extension
 * (lockdown-extension/) has the Chromebook sign it, and Google says whether
 * the answer came from a kiosk: 200 with an empty body, or 404.
 *
 * Off until both are set on the service (lockdown-extension/README.md):
 *   LOCKDOWN_EXTENSION_ID   the extension's id, installed with the kiosk app
 *   LOCKDOWN_GOOGLE_KEY     the service account's JSON key
 * Only schools whose Google admin let that service account in can pass.
 */

const API = "https://verifiedaccess.googleapis.com/v2/challenge";
const SCOPE = "https://www.googleapis.com/auth/verifiedaccess";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

type Account = { client_email: string; private_key: string };

function account(): Account | null {
  try {
    const k = JSON.parse(process.env.LOCKDOWN_GOOGLE_KEY || "");
    return typeof k?.client_email === "string" && typeof k?.private_key === "string" ? k : null;
  } catch { return null; }
}

export function extensionId(): string {
  const id = process.env.LOCKDOWN_EXTENSION_ID || "";
  return /^[a-p]{32}$/.test(id) ? id : "";
}

/** Whether Chromebooks can be checked at all. While not, they stay out (never let in unchecked). */
export function kioskReady(): boolean {
  return !!extensionId() && !!account();
}

let held: { email: string; token: string; until: number } | null = null;

async function accessToken(a: Account): Promise<string> {
  if (held && held.email === a.client_email && held.until > Date.now()) return held.token;
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: a.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  const sig = crypto.sign("RSA-SHA256", Buffer.from(body), a.private_key).toString("base64url");
  const res = await fetch(TOKEN_URL, {
    method: "POST", signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${body}.${sig}` }),
  });
  const out = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number };
  if (!res.ok || !out.access_token) throw new Error(`Google sign-in refused (${res.status})`);
  held = { email: a.client_email, token: out.access_token, until: Date.now() + Math.max(60, (out.expires_in ?? 3600) - 120) * 1000 };
  return held.token;
}

async function call(action: "generate" | "verify", body?: object): Promise<Response> {
  const a = account();
  if (!a) throw new Error("LOCKDOWN_GOOGLE_KEY is not set.");
  return fetch(`${API}:${action}`, {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${await accessToken(a)}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/** A challenge for the extension, or null when Google can't be asked. */
export async function kioskChallenge(): Promise<string | null> {
  try {
    const res = await call("generate");
    const out = await res.json().catch(() => ({})) as { challenge?: string };
    if (res.ok && out.challenge) return out.challenge;
    console.warn(`learning: Verified Access challenge refused (${res.status})`);
  } catch (e) {
    console.warn(`learning: Verified Access challenge failed: ${(e as Error).message}`);
  }
  return null;
}

/** "no" = not a kiosk of a school that let us in; "failed" = Google couldn't be asked. Anything unclear is never a yes. */
export async function isKiosk(challengeResponse: unknown): Promise<"yes" | "no" | "failed"> {
  if (typeof challengeResponse !== "string" || !challengeResponse || challengeResponse.length > 40_000) return "no";
  try {
    const res = await call("verify", { challengeResponse, expectedIdentity: "KIOSK_MODE" });
    if (res.status === 200) return "yes";
    console.warn(`learning: Verified Access said no (${res.status})`);
    return res.status >= 500 || res.status === 429 ? "failed" : "no";
  } catch (e) {
    console.warn(`learning: Verified Access check failed: ${(e as Error).message}`);
    return "failed";
  }
}

export function _resetForTests() { held = null; }
