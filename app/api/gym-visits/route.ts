import { env } from "node:process";
import { allowedOrigin, hasSession, preflight, reply } from "../../../lib/planner-access.ts";
import { gymVisits, validVisit, type VisitEdit } from "../../../lib/planner-visits.ts";

export const OPTIONS = preflight;

async function visits(request: Request) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to connect." }, 403);
  if (!await hasSession(request)) return reply(request, { error: "Enter the Planner password." }, 401);
  const token = env.PLANNER_GITHUB_TOKEN;
  if (!token) return reply(request, { error: "GitHub sync needs to be connected." }, 503);
  let edit: VisitEdit | undefined;
  if (request.method === "POST") {
    const body: unknown = await request.json().catch(() => null);
    if (!validVisit(body)) return reply(request, { error: "Choose today or an earlier date." }, 400);
    edit = body;
  }
  try {
    return reply(request, { dates: await gymVisits(token, edit) });
  } catch {
    return reply(request, { error: edit ? "Couldn’t confirm the gym visit." : "Couldn’t load gym visits." }, 503);
  }
}

export { visits as GET, visits as POST };
