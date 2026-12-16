import type { Metadata } from "next";
import { headers } from "next/headers";
import { lang } from "@/lib/access";
import { dict } from "@/lib/i18n";
import { Marks } from "@/components/TopBar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Exam" };

/** Safe Exam Browser closes by itself when it comes here (seb.ts quitURL); a Chromebook is ready for the next student. */
export default async function LockdownDone() {
  const d = dict(await lang());
  const chromebook = /\bCrOS\b/.test((await headers()).get("user-agent") || "");
  return (
    <main className="page stack" style={{ maxWidth: 480, paddingTop: 48 }}>
      <Marks />
      <h1>{d.ldDone}</h1>
      <p style={{ margin: 0 }}>{chromebook ? d.ldDoneKiosk : d.ldDoneSeb}</p>
      {chromebook && <div><a className="btn" href="/lockdown">{d.ldNextStudent}</a></div>}
    </main>
  );
}
