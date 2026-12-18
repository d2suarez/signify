import { NextResponse } from "next/server";
import { readMe } from "@/lib/auth";
import { ctx, isPolicyManager } from "@/lib/access";
import { saveLate, savePlans, saveScales, schoolLate, schoolPlans, schoolScales, versionValue } from "@/lib/school-grading";
import { normalizePolicy } from "@/lib/grading-policy";
import { normalizeScales } from "@/lib/grade-scale";
import { normalizePolicies } from "@/lib/late-policy";
import { impactOf, recordImpact, type Next } from "@/lib/policy-impact";
import { actorOf, audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const KEYS = { scales: "settings.scales", late: "settings.late", plans: "settings.plans" } as const;
type SavedKey = keyof typeof KEYS;

/**
 * The school's grading plans, grade scales or late policies (school admins, and people with "Manage grading policy").
 * Body: { key, baseVersion, value } or { key, baseVersion, restore: versionId }, with `confirm: true` once the
 * person has seen what it does: a save that moves grades, or leaves classes outside the policy, first answers
 * 409 { error: "impact", impact } (policy-impact.ts) and saves nothing.
 * A save that didn't start from the current version is refused (409) with the current one.
 */
export async function PUT(req: Request) {
  const me = await readMe();
  if (!me) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!isPolicyManager(me)) return NextResponse.json({ error: "Only people who manage the school's grading policy can change these." }, { status: 403 });
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 60_000) return NextResponse.json({ error: "Too large." }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "That wasn't a setting." }, { status: 400 });
  }
  if (typeof body?.key !== "string" || !Object.hasOwn(KEYS, body.key)) return NextResponse.json({ error: "Unknown setting." }, { status: 400 });
  const key = body.key as SavedKey, c = ctx(me), restoring = typeof body.restore === "string";
  const value: unknown = restoring ? await versionValue(me.tenantId, key, String(body.restore)) : body.value;
  if (restoring && value === null) return NextResponse.json({ error: "stale" }, { status: 409 });

  // Checked before anything is worked out from it; the save checks both again.
  const now = await { scales: schoolScales, late: schoolLate, plans: schoolPlans }[key](me.tenantId);
  if (Number(body.baseVersion) !== now.version) return NextResponse.json({ error: "stale", current: now }, { status: 409 });
  let next: Next;
  if (key === "late") next = { late: normalizePolicies(value) };
  else if (key === "scales") {
    const r = normalizeScales(value);
    if (!r.ok) return NextResponse.json({ error: "bad", problem: r.problem, band: r.band }, { status: 400 });
    next = { scales: r.scales };
  } else {
    const r = normalizePolicy(value);
    if (!r.ok) return NextResponse.json({ error: "bad", problem: r.problem, plan: r.plan }, { status: 400 });
    next = { plans: r.policy };
  }
  const impact = await impactOf(c, next);
  if (impact.length && body.confirm !== true) return NextResponse.json({ error: "impact", impact }, { status: 409 });

  const also = recordImpact({ ...c, name: me.name, bySchool: true }, key, impact);
  const r = "late" in next ? await saveLate(c, next.late, body.baseVersion, also)
    : "scales" in next ? await saveScales(c, next.scales, body.baseVersion, also)
      : await savePlans(c, next.plans, body.baseVersion, also);
  if (!r.ok) return r.reason === "stale" ? NextResponse.json({ error: "stale", current: r.current }, { status: 409 }) : NextResponse.json({ error: "bad" }, { status: 400 });
  await audit(actorOf(me), KEYS[key], { type: "school", id: me.tenantId },
    { version: r.setting.version, classesMoved: impact.filter((x) => x.changed).length, ...(restoring ? { restored: String(body.restore).slice(0, 80) } : {}) });
  return NextResponse.json({ ok: true, setting: r.setting });
}
