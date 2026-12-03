import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { AUDIT_RETENTION_DAYS, TICKET_RETENTION_DAYS, recentAudit } from "@/lib/audit";
import { timeAgo } from "@/lib/labels";

export const dynamic = "force-dynamic";
export const metadata = { title: "Activity" };

/**
 * What was deleted or switched off, and by whom. Changes to a ticket are on
 * the ticket itself; this covers everything else.
 */
export default async function ActivityPage() {
  await requireAdmin();
  const entries = await recentAudit(300);

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Activity</h1>
        <Link href="/dashboard/users" className="btn-secondary">Back to People</Link>
      </div>

      <p className="text-sm text-slate-600">
        Forms, categories, devices, articles, saved replies, recurring tasks and projects that were
        removed or switched off. Changes to a ticket are written on the ticket. Entries are kept for{" "}
        {Math.round(AUDIT_RETENTION_DAYS / 365)} years; resolved and closed tickets are deleted{" "}
        {Math.round(TICKET_RETENTION_DAYS / 365)} years after they were finished.
      </p>

      {entries.length === 0 ? (
        <p className="card px-4 py-3 text-sm text-slate-400">Nothing recorded yet.</p>
      ) : (
        <ul className="card divide-y divide-slate-100">
          {entries.map((e) => (
            <li key={e.id} className="flex items-start gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p>
                  <span className="font-semibold">{e.actorName}</span>{" "}
                  <span className="mono text-[13px] text-slate-500">{e.action}</span>{" "}
                  {e.target && <span className="font-semibold">{e.target}</span>}
                </p>
                {e.detail && <p className="text-slate-500">{e.detail}</p>}
              </div>
              <time className="flex-none text-xs text-slate-500" dateTime={e.ts.toISOString()} title={e.ts.toLocaleString()}>
                {timeAgo(e.ts)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
