import fs from "node:fs/promises";
import { prisma } from "./db";
import { uploadPath } from "./files";

/** How long the activity log keeps an entry. */
export const AUDIT_RETENTION_DAYS = 3 * 365;
/**
 * How long a finished ticket (resolved or closed) is kept after it was
 * finished. Tickets carry the requester's name and email, and often a
 * student's; two years covers a device's repair history across school years.
 */
export const TICKET_RETENTION_DAYS = 2 * 365;

const DAY_MS = 864e5;

type Actor = { id: string; name: string } | null;

/**
 * Record one action. Never lets a failed write break the action itself, but
 * says so in the server log (field names only, no personal details).
 */
export async function audit(actor: Actor, action: string, target = "", detail = "") {
  try {
    await prisma.auditEntry.create({
      data: {
        actorId: actor?.id ?? null,
        actorName: actor?.name ?? "Help desk",
        action,
        target: target.slice(0, 200),
        detail: detail.slice(0, 500),
      },
    });
  } catch (error) {
    console.error(`AUDIT WRITE FAILED [${action}]:`, error instanceof Error ? error.message : error);
  }
}

export async function recentAudit(limit = 300) {
  return prisma.auditEntry.findMany({ orderBy: { ts: "desc" }, take: limit });
}

/** Daily retention sweep: old finished tickets (with their files) and old log entries. */
export async function sweepRetention(now = Date.now()) {
  const ticketCutoff = new Date(now - TICKET_RETENTION_DAYS * DAY_MS);
  const finished = await prisma.ticket.findMany({
    where: {
      status: { in: ["RESOLVED", "CLOSED"] },
      OR: [
        { resolvedAt: { lt: ticketCutoff } },
        { resolvedAt: null, updatedAt: { lt: ticketCutoff } },
      ],
    },
    select: { id: true, attachments: { select: { id: true } } },
    take: 500,
  });
  if (finished.length) {
    // Files first: a ticket row without its files is harmless, files without
    // a ticket would never be found again.
    for (const t of finished) {
      for (const a of t.attachments) await fs.rm(uploadPath(a.id), { force: true });
    }
    await prisma.ticket.deleteMany({ where: { id: { in: finished.map((t) => t.id) } } });
    await audit(null, "retention.tickets_purged", `${finished.length} ticket(s)`,
      `Finished more than ${TICKET_RETENTION_DAYS} days ago.`);
  }

  const { count } = await prisma.auditEntry.deleteMany({
    where: { ts: { lt: new Date(now - AUDIT_RETENTION_DAYS * DAY_MS) } },
  });
  return { tickets: finished.length, auditEntries: count };
}
