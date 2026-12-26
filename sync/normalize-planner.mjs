import { readFileSync } from "node:fs";
import { normalizePlannerDates } from "../lib/planner-format.ts";

const input = readFileSync(0, "utf8");
if (process.argv[2] === "--with-gym-changes") {
  const { gymChanges, gymCsvRows, gymHeader, gymRemovals, removalRows } = await import("../lib/planner-gym.ts");
  const { previous, proposed } = JSON.parse(input);
  const now = new Date();
  const text = normalizePlannerDates(proposed, now);
  const gymRows = gymCsvRows(gymChanges(previous, text, now));
  const removedRows = removalRows(gymRemovals(previous, text, now));
  process.stdout.write(JSON.stringify({ text, gymRows, gymHeader, removedRows }));
} else {
  process.stdout.write(normalizePlannerDates(input));
}
