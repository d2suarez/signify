import type { Metadata } from "next";
import { lang } from "@/lib/access";
import { dict } from "@/lib/i18n";
import { Marks } from "@/components/TopBar";
import { KioskEntry } from "@/components/LockdownEntry";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Exam" };

/** The Chromebook exam app opens here (server.js ends any earlier student's pass first). */
export default async function LockdownStart() {
  const d = dict(await lang());
  return (
    <main className="page stack" style={{ maxWidth: 480, paddingTop: 48 }}>
      <Marks />
      <h1>{d.ldKioskTitle}</h1>
      <p style={{ margin: 0 }}>{d.ldKioskHow}</p>
      <KioskEntry d={{ code: d.ldCode, start: d.ldKioskStart, checking: d.ldChecking, gone: d.ldCodeGone, notKiosk: d.ldNotKiosk, failed: d.ldCheckFailed, off: d.ldKioskOff }} />
    </main>
  );
}
