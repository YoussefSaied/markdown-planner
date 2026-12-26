import { allowedOrigin, hasSession, preflight, reply } from "../../../lib/planner-access.ts";
import { env } from "node:process";
import { GitHubError, readFile, writeFile, writePlannerAndFiles, type RelatedFile } from "../../../lib/planner-github.ts";
import { appendArchivedNote, extractPlannerNote, MAX_BYTES, movePlannerEntry, moveTargets, normalizePlannerDates, removePlannerItem, setPlannerChecked } from "../../../lib/planner-format.ts";
import { gymChanges, gymCsvRows, gymHeader, gymRemovals, removalRows } from "../../../lib/planner-gym.ts";

export const OPTIONS = preflight;

const accessError = (error: unknown) => error instanceof GitHubError && [401, 403, 404].includes(error.status);

export async function GET(request: Request) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to connect." }, 403);
  if (!await hasSession(request)) return reply(request, { error: "Enter the Planner password." }, 401);
  try {
    const token = env.PLANNER_GITHUB_TOKEN;
    if (!token) return reply(request, { error: "GitHub sync needs to be connected." }, 503);
    return reply(request, { file: await readFile(token) });
  } catch (error) {
    if (accessError(error)) return reply(request, { error: "Reconnect GitHub to open your planner." }, 503);
    return reply(request, { error: "Couldn’t load the planner. Try again in a moment." }, 503);
  }
}

export async function POST(request: Request) {
  if (!allowedOrigin(request)) return reply(request, { error: "Open Planner to save changes." }, 403);
  if (!await hasSession(request)) return reply(request, { error: "Enter the Planner password." }, 401);
  const payload = await request.text();
  if (payload.length > 6 * MAX_BYTES) return reply(request, { error: "The planner file is too large." }, 413);
  let body;
  try {
    body = JSON.parse(payload);
  } catch {
    return reply(request, { error: "Reload Planner before saving." }, 400);
  }
  if (!body || typeof body.revision !== "string" || !/^[a-f0-9]{40}$/.test(body.revision)) {
    return reply(request, { error: "Reload Planner before saving." }, 400);
  }
  if (!["raw", "checkbox", "done", "move", "archive", "dates"].includes(body.kind)) return reply(request, { error: "Choose an edit to save." }, 400);

  try {
    const token = env.PLANNER_GITHUB_TOKEN;
    if (!token) return reply(request, { error: "Connect GitHub before saving." }, 403);
    const current = await readFile(token);
    const busy = { file: current, error: "The planner changed on another device. Review the latest version before saving." };
    if (current.revision !== body.revision) return reply(request, busy, 409);

    let text: string | undefined;
    let message: string;
    const now = new Date();
    const archived = body.kind === "archive" && Number.isSafeInteger(body.line)
      ? extractPlannerNote(current.text, body.line, now) : undefined;
    switch (body.kind) {
      case "archive":
        text = archived?.text;
        message = "Archive planner note";
        break;
      case "raw":
        text = typeof body.text === "string" ? body.text : undefined;
        message = "Edit planner from web app";
        break;
      case "checkbox":
        if (Number.isSafeInteger(body.line) && typeof body.checked === "boolean") {
          text = setPlannerChecked(current.text, body.line, body.checked);
        }
        message = "Update planner check marks";
        break;
      case "done":
        if (Number.isSafeInteger(body.line)) text = removePlannerItem(current.text, body.line);
        message = "Remove completed planner item";
        break;
      case "move": {
        const shortcut = moveTargets.find(({ id }) => id === body.destination)?.id;
        const destination = shortcut ?? (typeof body.destination?.date === "string" ? { date: body.destination.date } : undefined);
        if (Number.isSafeInteger(body.line) && destination) {
          text = movePlannerEntry(current.text, body.line, destination);
        }
        message = "Move planner item";
        break;
      }
      default:
        text = current.text;
        message = "Normalize planner dates and task order";
    }
    if (typeof text !== "string") return reply(request, { error: "This edit no longer matches the planner." }, 400);
    if (new TextEncoder().encode(text).length > MAX_BYTES) return reply(request, { error: "The planner file is too large." }, 413);
    text = normalizePlannerDates(text, now);
    if (new TextEncoder().encode(text).length > MAX_BYTES) return reply(request, { error: "The normalized planner file is too large." }, 413);
    if (text === current.text) return reply(request, { file: current });

    try {
      if (archived) {
        const file = await writePlannerAndFiles(token, text, current.revision, message, {
          path: "archive.md", update: (previous) => appendArchivedNote(previous, archived.note),
        });
        return reply(request, { file });
      }
      const history: RelatedFile[] = [];
      const changes = body.kind === "raw" ? gymChanges(current.text, text, now) : [];
      if (changes.length) {
        const rows = gymCsvRows(changes);
        history.push({
          path: "gym.csv", update: (previous) => (previous ?? gymHeader).trimEnd() + "\n" + rows,
        });
      }
      const removed = gymRemovals(current.text, text, now);
      if (removed.length) {
        const rows = removalRows(removed);
        history.push({
          path: "gym-removed.jsonl", update: (previous) => (previous ? previous.trimEnd() + "\n" : "") + rows,
        });
      }
      if (history.length) {
        const file = await writePlannerAndFiles(token, text, current.revision, "Update planner and gym history", ...history);
        return reply(request, { file });
      }
      return reply(request, { file: await writeFile(token, text, current.revision, message) });
    } catch (error) {
      if (error instanceof GitHubError && [409, 422].includes(error.status)) {
        const latest = await readFile(token);
        if (latest.revision !== current.revision) return reply(request, { ...busy, file: latest }, 409);
      }
      throw error;
    }
  } catch (error) {
    if (accessError(error)) return reply(request, { error: "GitHub couldn’t save the planner. Check that the token has Contents read and write access." }, 403);
    if (error instanceof GitHubError && error.status === 413) return reply(request, { error: "GitHub couldn’t update the file because it’s too large." }, 413);
    return reply(request, { error: "Couldn’t confirm the save. Reload to check the current version." }, 503);
  }
}
