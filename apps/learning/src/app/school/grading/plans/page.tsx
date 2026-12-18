import { requireMe } from "@/lib/auth";
import { ctx, isPolicyManager, isSchoolAdmin, lang } from "@/lib/access";
import { dict } from "@/lib/i18n";
import { effectivePolicy, schoolPlans, settingHistory } from "@/lib/school-grading";
import { classesOnPlans } from "@/lib/policy-impact";
import { POLICY_SETTINGS, startingPolicy } from "@/lib/grading-policy";
import { shapeText } from "@/lib/grading-words";
import { TopBar } from "@/components/TopBar";
import { SchoolSettingsMain } from "@/components/SchoolSettings";
import { When } from "@/components/When";
import { RestoreButton } from "@/components/PolicySave";
import { ClassesOnPlans, PlansEditor } from "@/components/GradingPlans";

export const dynamic = "force-dynamic";

/** The school's grading plans and who decides (gradebook plan step 3). Everyone can see the plans; only people who manage grading policy change them or see the classes. */
export default async function PlansPage() {
  const me = await requireMe();
  const L = await lang();
  const d = dict(L);
  const admin = isSchoolAdmin(me), canEdit = isPolicyManager(me);
  const [plans, policy] = await Promise.all([schoolPlans(me.tenantId), effectivePolicy(me.tenantId)]);
  const [history, classes] = canEdit
    ? await Promise.all([settingHistory(me.tenantId, "plans"), policy.set ? classesOnPlans(ctx(me), policy) : Promise.resolve([])])
    : [[], []];
  return (
    <>
      <TopBar />
      <SchoolSettingsMain current="plans" admin={admin} school={me.tenantName} d={d} maxWidth={900}>
        <h1 style={{ fontSize: 34 }}>{d.gpTitle}</h1>
        <p className="muted" style={{ margin: 0 }}>{d.gpHint}</p>
        {!canEdit && <p className="notice">{d.gpOnly}</p>}
        {(canEdit || plans.value) && (
          <section className="card stack" aria-label={d.gpTitle}>
            {!plans.value && <p className="notice" style={{ margin: 0 }}>{d.gpNotSet}</p>}
            <PlansEditor initial={plans.value ?? startingPolicy(d)} version={plans.version} canEdit={canEdit} d={d} />
            {history.length > 0 && (
              <details>
                <summary>{d.earlierVersions}</summary>
                <ul className="list">
                  {history.map((h) => h.value && (
                    <li key={h.id}>
                      <span className="grow">
                        {d.versionWord} {h.version} · <When iso={h.changedAt} lang={L} />
                        <span className="muted gp-small" style={{ display: "block" }}>
                          {h.value.plans.map((p) => `${p.name} (${shapeText({ method: p.method, categories: p.categories.map((c) => ({ ...c, dropLowest: c.drop })) }, d)})`).join(" · ")}
                        </span>
                        <span className="muted gp-small" style={{ display: "block" }}>{POLICY_SETTINGS.map((k) => `${d[`gpSet_${k}`]}: ${d[`gpMode_${h.value!.settings[k].mode}`]}`).join(" · ")}</span>
                      </span>
                      <RestoreButton settingKey="plans" versionId={h.id} baseVersion={plans.version} d={d} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
        {canEdit && policy.set && policy.plans.length > 0 && (
          <section className="card stack" aria-labelledby="gp-classes">
            <h2 className="label" id="gp-classes">{d.gpClasses}</h2>
            <p className="muted gp-small">{d.gpClassesHint}</p>
            <ClassesOnPlans classes={classes} plans={policy.plans} canEdit={canEdit} d={d} />
          </section>
        )}
      </SchoolSettingsMain>
    </>
  );
}
