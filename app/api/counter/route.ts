import { env } from "node:process";
import { allowedOrigin, hasSession, preflight, reply } from "../../../lib/planner-access.ts";
import { appendTick, readCounter, tickId } from "../../../lib/planner-counter.ts";
import { GitHubError, readFile, writeFile } from "../../../lib/planner-github.ts";

export const OPTIONS = preflight;

export async function GET(request: Request) {
  return handleCounter(request);
}

export async function POST(request: Request) {
  return handleCounter(request, true);
}

async function handleCounter(request: Request, write = false) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to connect." }, 403);
  if (!await hasSession(request)) return reply(request, { error: "Enter the Planner password." }, 401);
  const token = env.PLANNER_GITHUB_TOKEN;
  if (!token) return reply(request, { error: "GitHub sync needs to be connected." }, 503);

  let id: string | undefined;
  if (write) {
    const body = await request.json().catch(() => null) as { id?: unknown } | null;
    if (typeof body?.id !== "string" || !tickId.test(body.id)) {
      return reply(request, { error: "Invalid tick. Try again." }, 400);
    }
    id = body.id;
  }

  try {
    const now = new Date();
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = await readFile(token, "counter.csv");
      const { state, recorded } = readCounter(file.text, now, id);
      if (!id || recorded) return reply(request, { counter: state });
      const text = appendTick(file.text, id, now);
      try {
        await writeFile(token, text, file.revision, "Record planner counter tick", "counter.csv");
        const stamp = now.toISOString();
        const lastTick = state.lastTick && state.lastTick > stamp ? state.lastTick : stamp;
        return reply(request, { counter: { ...state, count: state.count + 1, lastTick } });
      } catch (error) {
        if (!(error instanceof GitHubError && [409, 422].includes(error.status))) throw error;
      }
    }
    return reply(request, { error: "The counter changed while saving. Try again." }, 503);
  } catch {
    return reply(request, { error: write ? "Couldn’t confirm the tick. Try again." : "Couldn’t load the counter." }, 503);
  }
}
