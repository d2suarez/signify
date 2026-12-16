import type { Metadata } from "next";
import { lang } from "@/lib/access";
import { dict } from "@/lib/i18n";
import { Marks } from "@/components/TopBar";
import { SebEntry } from "@/components/LockdownEntry";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Exam" };

/** The first page Safe Exam Browser opens: it shows its key, then goes to the assignment. */
export default async function LockdownEnter({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const t = String((await searchParams).t || "");
  const d = dict(await lang());
  return (
    <main className="page stack" style={{ maxWidth: 480, paddingTop: 48 }}>
      <Marks />
      <h1>{d.ldOpening}</h1>
      <SebEntry t={t} d={{ checking: d.ldChecking, gone: d.ldLinkGone, notSeb: d.ldNotSeb, failed: d.ldCheckFailed, retry: d.tryAgain, close: d.ldCloseSeb }} />
    </main>
  );
}
