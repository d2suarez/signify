import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import type { Dict } from "@/lib/i18n";
import { ltiToolMode } from "@/lib/lti-switch";
import { settingsSections, type SettingsId } from "@/lib/school-admin";

/**
 * The School settings page (Phase 4m, canvas NewAdminSettings): for school
 * admins, one page with its sections down the left (each with its shape and
 * a one-line hint) and the open section on the right. Everyone else sees
 * the section alone, as before.
 */
export function SchoolSettingsMain({ current, admin, school, d, maxWidth, children }: {
  current: SettingsId; admin: boolean; school: string; d: Dict; maxWidth: number; children: ReactNode;
}) {
  if (!admin) return <main className="page stack" style={{ maxWidth }}>{children}</main>;
  const sections = settingsSections(ltiToolMode());
  return (
    <main className="page page-wide ss-page">
      <header className="ss-head">
        <p className="ss-kicker">{school}</p>
        <p className="ss-title">{d.ssTitle}</p>
        <p className="muted" style={{ margin: 0 }}>{d.ssHint}</p>
      </header>
      <div className="ss-layout">
        <nav className="ss-nav" aria-label={d.ssTitle}>
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <Link href={s.href} className={`ss-link${s.id === current ? " is-current" : ""}`} aria-current={s.id === current ? "page" : undefined}>
                  <span className="ss-tile" aria-hidden="true"><span className={`shape ${s.shape}`} /></span>
                  <span className="ss-words"><b>{d[s.word]}</b><span>{d[s.sub]}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="stack ss-body" style={{ maxWidth } as CSSProperties}>{children}</div>
      </div>
    </main>
  );
}
