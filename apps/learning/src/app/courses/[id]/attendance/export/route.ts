import { courseAccess } from "@/lib/access";
import { attendanceCsv } from "@/lib/attendance-csv";
import { actorOf, audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** One class's attendance from ?from to ?to (at most a year) as CSV. The class's teachers only. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await courseAccess((await params).id);
  if (!access || access.course.role !== "teacher") return new Response("Not found.", { status: 404 });
  const res = await attendanceCsv(req, access.me.tenantId, access.course.id);
  if (res.ok) {
    const u = new URL(req.url);
    await audit(actorOf(access.me), "attendance.export", { type: "course", id: access.course.id },
      { course: access.course.name, from: u.searchParams.get("from"), to: u.searchParams.get("to") });
  }
  return res;
}
