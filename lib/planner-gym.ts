import { calendarDay, calendarKey, parsePlanner, type Entry, type Section } from "./planner-format.ts";

export type GymChange = { date: string; exercise: string; previous: string; value: string };
type Measurement = { exercise: string; value: string; amount: number; unit: string };

export const gymHeader = "date,exercise,previous,value\n";

export type RemovedExercise = {
  date: string; exercise: string; value: string; index: number; markdown: string; copies: number;
};
type GymEntry = Extract<Entry, { kind: "text" }>;

const measurement = /^(.*?\p{L}.*?)[: \t]+(\d+(?:[.,]\d+)?)(?:[ \t]*(kg|lbs?|cm|mm|in))?$/iu;

export function exerciseParts(label: string) {
  const match = measurement.exec(label);
  if (!match) return { exercise: label, value: "" };
  const [, exercise, amount, unit] = match;
  return { exercise, value: amount + (unit ? " " + unit : "") };
}

function exerciseKey(name: string) {
  return name.trim().replace(/[ \t]+/g, " ").toLowerCase();
}

export function exerciseLabel(name: string, value: string) {
  const exercise = name.trim();
  if (!exercise || /[\r\n]|<!--/.test(exercise)) return;
  const combined = [exercise, value.trim()].filter(Boolean).join(" ");
  if (value.trim() && exerciseParts(combined).exercise !== exercise) return;
  return combined;
}

function gymEntries(section: Section) {
  return section.entries.filter((entry): entry is GymEntry => entry.kind === "text" && entry.editable);
}

function gymSection(source: string) {
  return parsePlanner(source).find(({ title }) => title.toLowerCase() === "gym");
}

function exerciseCounts(entries: GymEntry[]) {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const key = exerciseKey(exerciseParts(entry.label).exercise);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// Keep the exact Markdown block so recovery also restores notes, units and formatting.
export function gymRemovals(previous: string, source: string, now = new Date()): RemovedExercise[] {
  if (previous === source) return [];
  const before = gymSection(previous);
  const after = gymSection(source);
  if (!before || !after) return [];
  const old = gymEntries(before);
  const remaining = gymEntries(after);
  if (old.length <= remaining.length) return [];
  const lines = previous.split(/\r\n|\r|\n/);
  const date = calendarKey(calendarDay(0, now));
  const copies = exerciseCounts(old);
  const removed: RemovedExercise[] = [];
  // Match unchanged rows before considering edits to another row with the same name.
  const missing = old.filter((entry) => {
    const index = remaining.findIndex((other) => other.label === entry.label && other.details === entry.details);
    if (index < 0) return true;
    remaining.splice(index, 1);
    return false;
  });
  for (const entry of missing) {
    const { exercise, value } = exerciseParts(entry.label);
    const index = remaining.findIndex((other) => exerciseKey(exerciseParts(other.label).exercise) === exerciseKey(exercise));
    if (index >= 0) {
      remaining.splice(index, 1);
      continue;
    }
    const key = exerciseKey(exercise);
    const count = copies.get(key)!;
    copies.set(key, count - 1);
    removed.push({ date, exercise, value, index: old.indexOf(entry), copies: count,
      markdown: lines.slice(entry.line, entry.detailsEnd).join("\n") });
  }
  return removed;
}

export function removalRows(removed: RemovedExercise[]) {
  return removed.map((item) => JSON.stringify(item) + "\n").join("");
}

export function readRemovals(text: string): RemovedExercise[] {
  return text.split(/\r?\n/).filter(Boolean).map((row) => {
    const item = JSON.parse(row);
    if (!item || typeof item.exercise !== "string" || typeof item.value !== "string" ||
        typeof item.markdown !== "string" || typeof item.date !== "string" ||
        !Number.isSafeInteger(item.copies) || item.copies < 1 ||
        !Number.isSafeInteger(item.index) || item.index < 0) throw new Error("Invalid removed exercise");
    return item;
  }).reverse();
}

export function recoverableExercises(section: Section, removed: RemovedExercise[]) {
  const active = exerciseCounts(gymEntries(section));
  const seen = new Set<string>();
  return removed.filter(({ exercise, copies }) => {
    const key = exerciseKey(exercise);
    if (seen.has(key) || (active.get(key) ?? 0) + 1 !== copies) return false;
    seen.add(key);
    return true;
  });
}

export function restoreGymExercise(source: string, item: RemovedExercise): string | undefined {
  const section = gymSection(source);
  if (!section || !recoverableExercises(section, [item]).length) return;
  const entries = gymEntries(section);
  const rows = source.split(/(\r\n|\n|\r)/);
  const first = section.start + 1;
  const position = entries[item.index]?.line ?? entries.at(-1)?.detailsEnd ??
    (first < section.end && !rows[2 * first].trim() ? first + 1 : first);
  const block = item.markdown.split("\n");
  const ending = rows[2 * section.start + 1] || rows[1] || "\n";
  const insert = block.join(ending);
  // Preserve line endings throughout the rest of the planner.
  if (position * 2 >= rows.length) rows.push(ending, insert);
  else rows.splice(position * 2, 0, insert, ending);
  const text = rows.join("");
  const updated = gymSection(text);
  const restored = updated && gymEntries(updated).find((entry) => entry.line === position);
  if (!restored || restored.detailsEnd !== position + block.length) return;
  const { exercise, value } = exerciseParts(restored.label);
  if (exercise === item.exercise && value === item.value) return text;
}

function readMeasurement(label: string): Measurement | undefined {
  const match = measurement.exec(label);
  if (!match) return;
  const exercise = match[1].replace(/[ \t]+/g, " ");
  if (/^[=+\-@]/.test(exercise)) return;
  const value = match[2] + (match[3] ? ` ${match[3]}` : "");
  const amount = Number(match[2].replace(",", "."));
  const unit = (match[3] ?? "").toLowerCase().replace(/^lbs$/, "lb");
  return { exercise, value, amount, unit };
}

function measurements(source: string, now: Date) {
  const gym = parsePlanner(source, now).find(({ title }) => title.toLowerCase() === "gym");
  const results = new Map<string, Measurement | null>();
  for (const entry of gym?.entries ?? []) {
    if (entry.kind !== "text" || !entry.editable || entry.time || entry.duration) continue;
    const item = readMeasurement(entry.label);
    if (!item) continue;
    const key = item.exercise.toLowerCase();
    // An exercise name must identify one row in each version.
    results.set(key, results.has(key) ? null : item);
  }
  return results;
}

// New exercises have no change row yet. Use their saved value, so the first
// edit can show progress even before its background save finishes.
export function gymStartingValues(saved: string, newestFirst: GymChange[]) {
  const starts = measurements(saved, new Date());
  // /api/gym returns reverse append order, including edits on the same day.
  for (const { exercise, previous } of newestFirst) {
    const key = exerciseKey(exercise);
    if (starts.get(key) === null) continue; // Duplicate names are ambiguous.
    const first = readMeasurement(`${exercise} ${previous}`);
    if (first && exerciseKey(first.exercise) === key) starts.set(key, first);
  }
  return starts;
}

export function exerciseProgress(starts: ReturnType<typeof gymStartingValues>, label: string) {
  const current = readMeasurement(label);
  if (!current) return;
  const first = starts.get(exerciseKey(current.exercise));
  if (!first || first.amount <= 0 || current.unit !== first.unit) return;
  const percent = Math.round((current.amount - first.amount) * 1000 / first.amount) / 10;
  if (!Number.isFinite(percent)) return;
  return { first: first.value, percent };
}

export function gymChanges(previous: string, source: string, now = new Date()): GymChange[] {
  if (previous === source) return [];
  const before = measurements(previous, now);
  const date = calendarKey(calendarDay(0, now));
  const changes: GymChange[] = [];
  for (const [key, current] of measurements(source, now)) {
    const old = before.get(key);
    if (old && current && (old.amount !== current.amount || old.unit !== current.unit)) {
      changes.push({ date, exercise: current.exercise, previous: old.value, value: current.value });
    }
  }
  return changes;
}

export function gymCsvRows(changes: GymChange[]) {
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  return changes.map(({ date, exercise, previous, value }) =>
    `${date},${quote(exercise)},${quote(previous)},${quote(value)}\n`).join("");
}

export function readGymCsv(csv: string): GymChange[] {
  const [header, ...rows] = csv.trimEnd().split(/\r?\n/);
  if (header !== gymHeader.trimEnd()) throw new Error("Invalid gym history header");
  return rows.map((row) => {
    const columns = /^(\d{4}-\d{2}-\d{2}),"((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)"$/.exec(row);
    if (!columns) throw new Error("Invalid gym history row");
    const [date, exercise, previous, value] = columns.slice(1).map((field) => field.replaceAll('""', '"'));
    return { date, exercise, previous, value };
  });
}
