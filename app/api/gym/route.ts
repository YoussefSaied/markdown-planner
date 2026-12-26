import { env } from "node:process";
import { allowedOrigin, hasSession, preflight, reply } from "../../../lib/planner-access.ts";
import { readGymHistory, readRemovedExercises } from "../../../lib/planner-github.ts";
import { readGymCsv, readRemovals } from "../../../lib/planner-gym.ts";

export const OPTIONS = preflight;

export async function GET(request: Request) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to connect." }, 403);
  if (!await hasSession(request)) return reply(request, { error: "Enter the Planner password." }, 401);
  const token = env.PLANNER_GITHUB_TOKEN;
  if (!token) return reply(request, { error: "GitHub sync needs to be connected." }, 503);
  try {
    const [history, removed] = await Promise.all([readGymHistory(token), readRemovedExercises(token)]);
    return reply(request, { changes: readGymCsv(history).reverse(), removed: readRemovals(removed) });
  } catch {
    return reply(request, { error: "Couldn’t load gym history. Try refreshing." }, 503);
  }
}
