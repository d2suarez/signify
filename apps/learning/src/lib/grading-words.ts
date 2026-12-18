import type { Dict } from "./i18n";
import { ruleText, type Applied, type LatePolicies } from "./late-policy";
import type { Difference, PlanMethod } from "./grading-policy";

/** How a class is graded, and what doesn't fit, in plain words. Pure: pages, the browser and tests say it the same way. */

const fill = (s: string, v: Record<string, string | number>) => Object.entries(v).reduce((t, [k, x]) => t.split(`{${k}}`).join(String(x)), s);
export const methodWord = (m: PlanMethod, d: Dict) => ({ points: d.byPoints, weighted: d.byWeight, standards: d.byStandards }[m].toLowerCase());

type Shape = { method: PlanMethod; categories: { name: string; weight: number; dropLowest: number }[] };
/** Just the method and its categories: "weighted categories: Homework 20%, Tests 80%". */
export function shapeText(s: Shape, d: Dict): string {
  const cats = s.method === "weighted" ? s.categories.map((c) => `${c.name} ${c.weight}%`) : [];
  const drops = s.method === "standards" ? [] : s.categories.filter((c) => c.dropLowest > 0).map((c) => `${c.name}: ${c.dropLowest}`);
  return [methodWord(s.method, d) + (cats.length ? `: ${cats.join(", ")}` : ""), ...(drops.length ? [fill(d.gsDrop, { list: drops.join(", ") })] : [])].join("; ");
}

/** The one sentence at the top of a class's grading settings. */
export function summaryText(
  s: Shape & { scaleName: string; ownScale: boolean; late: { own: Pick<Applied, "kind" | "percent" | "max"> | null; school: LatePolicies["rules"] } }, d: Dict,
): string {
  const lead = s.method === "weighted" && s.categories.length
    ? fill(d.gsWeighted, { list: s.categories.map((c) => `${c.name} ${c.weight}%`).join(", ") })
    : s.method === "standards" ? d.gsStandards : s.method === "weighted" ? d.gsWeighted.replace(" ({list})", "") : d.gsPoints;
  const drops = s.method === "standards" ? [] : s.categories.filter((c) => c.dropLowest > 0).map((c) => `${c.name}: ${c.dropLowest}`);
  const scale = s.ownScale ? d.gsOwnScale : fill(d.gsScale, { name: s.scaleName });
  const rest = drops.length ? `, ${fill(d.gsDrop, { list: drops.join(", ") })} ${d.gsAnd} ${scale}` : ` ${d.gsAnd} ${scale}`;
  if (s.method === "standards") return `${lead}${rest}.`;
  const small = (t: string) => t.charAt(0).toLowerCase() + t.slice(1).replace(/\.$/, "");
  const { own, school } = s.late;
  const late = own ? fill(d.gsLateRule, { rule: small(ruleText(own, d)) })
    : !school.length ? d.gsLateNone
      : school.length === 1 && !school[0].categories.length && !school[0].kinds.length ? fill(d.gsLateRule, { rule: small(ruleText(school[0], d)) }) : d.gsLateSchool;
  return `${lead}${rest}; ${late}.`;
}

export function differenceText(x: Difference, d: Dict): string {
  switch (x.kind) {
    case "noPlan": return d.gdNoPlan;
    case "planGone": return d.gdPlanGone;
    case "method": return fill(d.gdMethod, { has: methodWord(x.has, d), wants: methodWord(x.wants, d) });
    case "weight": return fill(x.min === x.max ? d.gdWeightOne : d.gdWeight, x);
    case "total": return fill(d.gdTotal, x);
    case "missing": return fill(d.gdMissing, x);
    case "extra": return fill(d.gdExtra, x);
    case "drop": return fill(x.min === x.max ? d.gdDropOne : d.gdDrop, x);
  }
}
