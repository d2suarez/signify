import type { Dict, Lang } from "@/lib/i18n";
import type { ClassChange, Snapshot } from "@/lib/class-grading";
import { ruleText, type Applied } from "@/lib/late-policy";
import { shapeText } from "@/lib/grading-words";
import { When } from "./When";

/** What was, what it became, who and when: for the class's teachers only. */
export function GradingHistory({ changes, bands, lang, d }: { changes: ClassChange[]; bands: { id: string; name: string }[]; lang: Lang; d: Dict }) {
  if (!changes.length) return <p className="empty" style={{ margin: 0 }}>{d.gcNoHistory}</p>;
  const scale = (s: Snapshot) => (!s.scale ? d.gcScaleGrades.replace(" ({name})", "") : "band" in s.scale ? bands.find((b) => b.id === (s.scale as { band: string }).band)?.name ?? "—" : d.gcScaleOwn);
  const words = (c: ClassChange, s: Snapshot): string => {
    if (c.what === "scale") return scale(s);
    if (c.what === "late") return s.late ? ruleText(s.late as Applied, d) : d.useSchoolLate;
    if (c.what === "standards") return "";
    return `${s.plan?.name ? `${s.plan.name}: ` : ""}${shapeText(s, d)}`;
  };
  return (
    <ul className="list">
      {changes.map((c) => {
        const who = c.bySchool ? d.gcBySchool.replace("{who}", c.by) : c.by;
        const was = c.what === "school" ? "" : words(c, c.was), became = c.what === "school" ? "" : words(c, c.became);
        return (
          <li key={c.id}>
            <span className="grow">
              <b>{d[`gcWhat_${c.what}`]}</b> <span className="muted">· {who} · <When iso={c.at} lang={lang} /></span>
              {c.what === "school"
                ? <span className="gp-small" style={{ display: "block" }}>{d[`gcSchool_${c.became.setting}`].replace("{n}", String(c.became.students ?? 0))}</span>
                : was === became ? <span className="gp-small" style={{ display: "block" }}>{d.gcOtherChange}</span> : (
                  <>
                    <span className="gp-small" style={{ display: "block" }}>{d.gcWas}: {was}</span>
                    <span className="gp-small" style={{ display: "block" }}>{d.gcBecame}: {became}</span>
                  </>
                )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
