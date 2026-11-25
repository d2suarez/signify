import { NextResponse } from "next/server";
import { readMe, myClasses } from "@/lib/auth";
import { myCourses } from "@/lib/courses";
import { nowFor } from "@/lib/now";
import { todayIn } from "@/lib/planner";
import { SCHOOL_TZ } from "@/lib/school-grading";

export const dynamic = "force-dynamic";

/** The top bar's Now tab (components/NowMenu.tsx): live classes and today's lessons. */
export async function GET() {
  const me = await readMe();
  if (!me) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { classes } = await myClasses();
  const courses = await myCourses(me.tenantId, classes, me.id);
  const data = await nowFor(me.tenantId, courses, todayIn(SCHOOL_TZ));
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
