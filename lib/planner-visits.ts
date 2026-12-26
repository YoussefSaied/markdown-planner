import { calendarDay, calendarKey, dateFromKey } from "./planner-format.ts";
import { GitHubError, mainCommit, readFile, writeFile } from "./planner-github.ts";

export type VisitEdit = { date: string; attended: boolean };

export function validVisit(edit: unknown, now = new Date()): edit is VisitEdit {
  if (!edit || typeof edit !== "object") return false;
  const { date, attended } = edit as Partial<VisitEdit>;
  return typeof attended === "boolean" && typeof date === "string" && !!dateFromKey(date) &&
    date <= calendarKey(calendarDay(0, now));
}

function parseVisits(csv: string) {
  const [header, ...dates] = csv.trimEnd().split(/\r?\n/);
  if (header !== "date" || dates.some((date) => !dateFromKey(date))) throw new Error("Invalid gym visits");
  return new Set(dates);
}

async function readVisits(token: string) {
  // A cached 404 from before the first check-in is only valid for that commit.
  // Resolve main again on every read, including retries after a write conflict.
  const commit = await mainCommit(token);
  try {
    const { text, revision } = await readFile(token, "gym-visits.csv", commit);
    return { dates: parseVisits(text), revision };
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return { dates: new Set<string>(), revision: undefined };
    }
    throw error;
  }
}

// Apply an explicit state to the latest file. A retry can never toggle a day twice.
export async function gymVisits(token: string, edit?: VisitEdit) {
  for (let attempt = 0; ; attempt++) {
    const { dates, revision } = await readVisits(token);
    if (!edit || dates.has(edit.date) === edit.attended) return [...dates].sort();
    if (edit.attended) dates.add(edit.date);
    else dates.delete(edit.date);
    const sorted = [...dates].sort();
    try {
      await writeFile(token, ["date", ...sorted, ""].join("\n"), revision, "Update gym visits", "gym-visits.csv");
      return sorted;
    } catch (error) {
      if (attempt >= 2 || !(error instanceof GitHubError && [409, 422].includes(error.status))) throw error;
    }
  }
}
