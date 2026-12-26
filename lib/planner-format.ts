export const MAX_BYTES = 128 * 1024;

export type PlannerFile = { text: string; revision: string };
type Line = { text: string; ending: string };
type GroceryItem = { line: number; label: string; checked: boolean };
type TaskSchedule = { date: string; labelStart: number; labelEnd: number; labelWithoutDate: string };
type TrailingTaskTime = { contentStart: number; timeStart: number };
export type TaskFields = { label: string; time: string; duration: string; details?: string };
type TextEntry = {
  kind: "text"; line: number; indent: number; editable: boolean; checked: boolean;
  details: string; detailsEnd: number; schedule?: TaskSchedule; trailingTime?: TrailingTaskTime;
} & TaskFields;
export type Entry =
  | {
    kind: "grocery"; line: number; name: string; label: string; time: string; duration: string; checked: boolean;
    items: GroceryItem[]; trailingTime?: TrailingTaskTime;
  }
  | TextEntry;
export const moveTargets = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "general", label: "General Todo" },
] as const;
type ShortcutDestination = typeof moveTargets[number]["id"];
export type Destination = ShortcutDestination | { date: string };
export type TaskLocation = number | { date: string } | "general";
export type Section = {
  kind: "day" | "other";
  title: string;
  date: string;
  start: number;
  end: number;
  entries: Entry[];
  hasSubheadings?: boolean;
  noteHeadings?: { line: number; firstEntry: number; title: string; date: string }[];
};

function splitLines(text: string): Line[] {
  const parts = text.split(/(\r\n|\n|\r)/);
  return parts.filter((_, index) => index % 2 === 0)
    .map((text, index) => ({ text, ending: parts[index * 2 + 1] ?? "" }));
}

const plannerDate = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC",
});

export function calendarDay(offset: number, now = new Date()): Date {
  const [day, month, year] = plannerDate.format(now).split("/").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset));
}

export function calendarKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dateFromKey(value: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isNaN(date.getTime()) && calendarKey(date) === value) return date;
}

function joinLines(lines: Line[]): string {
  return lines.map(({ text, ending }) => text + ending).join("");
}

const dayHeading = /^([ ]{0,3}##[ \t]+)(today|tomorrow|tommorow)(?:[ \t]+\(([^)]*)\))?([ \t]+#+)?([ \t]*)$/i;
const datedHeading = /^([ ]{0,3}##[ \t]+)\d{4}-\d{2}-\d{2}(?:[ \t]+\((?:today|tomorrow)\))?(?=[ \t]|<!--|$)/i;
const heading = /^ {0,3}##\s+(.+?)\s*$/;
const subheading = /^ {0,3}#{3,6}(?:[ \t]+|$)/;
const listPrefix = /^([-*+]\s+|\d+[.)]\s+)/;
const checkbox = /^\[([ xX])\]\s+/;
const timed = /^(\d{1,2}(?:h(?:\d{2})?|:\d{2}))\s+(.+)$/i;
const timeTail = /^(.+?)[ \t]+((?:[01]?\d|2[0-3])(?:h(?:[0-5]\d)?|:[0-5]\d))$/i;
const weekdayTaskDate = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)[ \t]+(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\w/])/gi;
const shortTaskDate = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?=[ \t:–—-])/;
const isoTaskDate = /^(\d{4}-\d{2}-\d{2})(?=[ \t:–—-])/;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const timeValue = /^\d{1,2}(?:h(?:\d{2})?|:\d{2})$/i;
const durationValue = /^(?:\d+h[0-5]\d|(?:\d+(?:[.,]\d+)?[ \t]*(?:hours?|hrs?|h|minutes?|mins?|m|days?|d|weeks?|w)[ \t]*)+)$/i;
const durationTail = /[ \t]+\(([^()]*)\)$/;
const detailLine = /^([ \t]+)>[ \t]?(.*)$/;
const grocery = /^(coop(?:\s+(?:city|pronto))?|migros|aldi|lidl|denner|spar|groceries|grocery(?: list)?|shopping(?: list)?|supermarket):?$/i;
const groceryDone = / <!-- done -->(?=[ \t]*$)/;
const separator = /^\s*(?:\*\s*){3,}$|^\s*(?:-\s*){3,}$/;
const comment = /<!--[\s\S]*?(?:-->|$)/g;
const datedNoteHeading = /^ {0,3}<!--\s*([^\s<>][^<>]*?)\s+(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*-->\s*$/;
const hidden = /^\s*(?:`{3,}|~{3,})/;
const storeNames: Record<string, string> = { aldi: "Aldi", lidl: "Lidl", spar: "SPAR", "coop city": "Coop City", "coop pronto": "Coop Pronto" };

function sectionDate(title: string, now: Date): string {
  const dated = /^(\d{4}-\d{2}-\d{2})(?:[ \t]+\((?:today|tomorrow)\))?$/i.exec(title);
  if (dated && dateFromKey(dated[1])) return dated[1];
  const legacy = /^(today|tomorrow|tommorow)(?:\s+\(([^)]+)\))?$/i.exec(title);
  if (!legacy) return "";
  if (!legacy[2]) return calendarKey(calendarDay(legacy[1].toLowerCase() === "today" ? 0 : 1, now));
  const written = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(legacy[2].trim());
  const key = written ? [written[3], written[2].padStart(2, "0"), written[1].padStart(2, "0")].join("-") : legacy[2].trim();
  return dateFromKey(key) ? key : "";
}

function relativeDayTitles(now: Date): Record<string, string | undefined> {
  const today = calendarKey(calendarDay(0, now));
  const tomorrow = calendarKey(calendarDay(1, now));
  return { [today]: today + " (today)", [tomorrow]: tomorrow + " (tomorrow)" };
}

function groceryName(title: string) {
  const name = title.toLowerCase().replace(/:$/, "");
  return storeNames[name] ?? name[0].toUpperCase() + name.slice(1);
}

function editLabel(label: string): string | undefined {
  const value = label.trim();
  if (value && !/[\r\n]/.test(value) && !/^#(?:[ \t]|#)|^<!--|^~~~/.test(value) && !hidden.test(value)) return value;
}

function nearbyTaskDate(day: string, month: string, writtenYear: string | undefined, reference: Date): Date | undefined {
  const year = reference.getUTCFullYear();
  const years = writtenYear ? [writtenYear] : [year, year - 1, year + 1];
  const monthDay = month.padStart(2, "0") + "-" + day.padStart(2, "0");
  return years.map((year) => dateFromKey(year + "-" + monthDay)).filter((date) => date !== undefined)
    .sort((a, b) => Math.abs(+a - +reference) - Math.abs(+b - +reference))[0];
}

function taskSchedule(label: string, original: string, labelStart: number, section: Section, now: Date): TaskSchedule | undefined {
  const [weekday, extra] = label.matchAll(weekdayTaskDate);
  const short = shortTaskDate.exec(label);
  const iso = isoTaskDate.exec(label);
  const match = weekday ?? short ?? iso;
  if (!match || extra || (weekday && (short || iso))) return;

  let date: Date | undefined;
  if (iso) {
    date = dateFromKey(iso[1]);
  } else {
    const reference = dateFromKey(section.date) ?? calendarDay(0, now);
    const [day, month, year] = match.slice(weekday ? 2 : 1);
    date = nearbyTaskDate(day, month, year, reference);
  }
  if (!date || (weekday && weekdays[date.getUTCDay()] !== weekday[1].toLowerCase())) return;

  const start = match.index ?? 0;
  const end = start + match[0].length;
  const originalLabel = original.slice(labelStart, labelStart + label.length);
  if (originalLabel.slice(start, end) !== match[0]) return;
  let before = originalLabel.slice(0, start).trimEnd();
  let after = originalLabel.slice(end).trimStart();
  if (before.endsWith("(") && after.startsWith(")")) {
    before = before.slice(0, -1).trimEnd();
    after = after.slice(1).trimStart();
  }
  if (!before) after = after.replace(/^[-–—,:]\s*/, "");
  if (!after) before = before.replace(/(?:\s+[-–—]|[,:])$/, "").trimEnd();
  const gap = before && after && !/^[,.;:!?]/.test(after) ? " " : "";
  const labelWithoutDate = editLabel(before + gap + after);
  if (labelWithoutDate && !shortTaskDate.test(labelWithoutDate) && !isoTaskDate.test(labelWithoutDate)) {
    return { date: calendarKey(date), labelStart, labelEnd: labelStart + label.length, labelWithoutDate };
  }
}

function normalizeTaskLine(row: Line, { schedule, trailingTime, time }: Pick<TextEntry, "schedule" | "trailingTime" | "time">) {
  let shift = 0;
  if (schedule) {
    const { labelStart, labelEnd, labelWithoutDate } = schedule;
    row.text = row.text.slice(0, labelStart) + labelWithoutDate + row.text.slice(labelEnd);
    shift = labelWithoutDate.length - (labelEnd - labelStart);
  }
  if (trailingTime) {
    const { contentStart } = trailingTime;
    const timeStart = trailingTime.timeStart + shift;
    const title = row.text.slice(contentStart, timeStart).trimEnd();
    row.text = row.text.slice(0, contentStart) + time + " " + title + row.text.slice(timeStart + time.length);
  }
}

export function taskLine({ label, time, duration }: TaskFields): string | undefined {
  const name = editLabel(label);
  const start = time.trim();
  const length = duration.trim().replace(/^\((.*)\)$/, "$1").trim();
  if (!name || (start && !timeValue.test(start)) || (length && !durationValue.test(length))) return;
  return [start, name, length && "(" + length + ")"].filter(Boolean).join(" ");
}

function taskDuration(text: string) {
  const match = durationTail.exec(text);
  return match && durationValue.test(match[1].trim()) ? match : null;
}

function readTaskFields(content: string, allowTimeAtEnd: boolean) {
  const prefix = timed.exec(content);
  const title = prefix?.[2] ?? content;
  let duration = taskDuration(title);
  let label = duration ? title.slice(0, duration.index) : title;
  const suffix = prefix || !allowTimeAtEnd ? null : timeTail.exec(label);
  const trailingTimeOffset = suffix ? label.length - suffix[2].length : undefined;
  if (suffix) {
    label = suffix[1].trimEnd();
    if (!duration) {
      duration = taskDuration(label);
      if (duration) label = label.slice(0, duration.index);
    }
  }
  return {
    label,
    time: prefix?.[1] ?? suffix?.[2] ?? "",
    duration: duration?.[1].trim() ?? "",
    offset: content.length - title.length,
    trailingTimeOffset,
  };
}

export function parsePlanner(source: string, now = new Date()): Section[] {
  // Keep line numbers aligned with the original, including inside HTML comments.
  const original = splitLines(source);
  const visible = source.replace(comment, (match) => match.replace(/[^\r\n]/g, " "));
  const lines = visible === source ? original : splitLines(visible);
  const sections: Section[] = [];
  let section: Section = { kind: "other", title: "Notes", date: "", start: -1, end: lines.length, entries: [] };
  let currentList: Extract<Entry, { kind: "grocery" }> | undefined;
  let fence: string | undefined;
  for (const [index, { text }] of lines.entries()) {
    const previous = section.entries.at(-1);
    if (!fence && previous?.kind === "text" && previous.editable && previous.detailsEnd === index) {
      const note = detailLine.exec(original[index].text);
      const taskIndent = original[previous.line].text.match(/^[ \t]*/)?.[0].length ?? 0;
      if (note && note[1].length > taskIndent) {
        previous.details += (index === previous.line + 1 ? "" : "\n") + note[2];
        previous.detailsEnd++;
        continue;
      }
    }
    const marker = hidden.exec(text)?.[0].trim();
    if (marker && (!fence || marker[0] === fence[0])) {
      fence = fence ? undefined : marker;
      currentList = undefined;
      continue;
    }
    const header = !fence && heading.exec(text);
    if (header) {
      section.end = index;
      if (section.entries.length || section.start >= 0) sections.push(section);
      const title = header[1].replace(/\s+#+$/, "");
      const date = sectionDate(title, now);
      section = { kind: date ? "day" : "other", title, date, start: index, end: lines.length, entries: [] };
      currentList = grocery.test(title)
        ? { kind: "grocery", line: index, name: groceryName(title), label: title, time: "", duration: "", checked: groceryDone.test(original[index].text), items: [] }
        : undefined;
      if (currentList) section.entries.push(currentList);
      continue;
    }
    if (!fence && subheading.test(text)) section.hasSubheadings = true;
    if (!fence && (!text.trim() || separator.test(text) || /^ {0,3}# /.test(text))) {
      // A dated caption groups entries for display only. Never make it a movable task.
      const caption = datedNoteHeading.exec(original[index].text);
      if (caption && section.start >= 0 && !section.date && !isGeneralTodo(section) && !grocery.test(section.title)) {
        section.noteHeadings ??= [];
        section.noteHeadings.push({ line: index, firstEntry: section.entries.length, title: caption[1], date: caption[2] });
      }
      // A blank line before the first bullet keeps the grocery block valid Markdown.
      if (currentList?.line !== section.start && (text.trim() || currentList?.items.length)) currentList = undefined;
      continue;
    }
    if (!text.trim()) continue;
    const trimmed = text.trim();
    if (currentList && currentList.line !== section.start && !currentList.items.length &&
      index > currentList.line + 1 && !listPrefix.test(trimmed)) currentList = undefined;
    const body = trimmed.replace(listPrefix, "");
    const box = !fence ? checkbox.exec(body) : null;
    const content = box ? body.slice(box[0].length) : body;
    const { label, time, duration, offset, trailingTimeOffset } = fence
      ? { label: content, time: "", duration: "", offset: 0, trailingTimeOffset: undefined }
      : readTaskFields(content, !currentList || !box);
    const store = !fence && !box && grocery.test(label);
    const contentStart = text.indexOf(trimmed) + trimmed.length - content.length;
    const trailingTime = trailingTimeOffset === undefined ? undefined
      : { contentStart, timeStart: contentStart + trailingTimeOffset };
    if (store) {
      currentList = {
        kind: "grocery", line: index, name: groceryName(label), label, time, duration, trailingTime,
        checked: groceryDone.test(original[index].text), items: [],
      };
      section.entries.push(currentList);
    } else if (currentList && !time && !/^#/.test(body)) {
      currentList.items.push({ line: index, label: content, checked: Boolean(box?.[1].trim()) });
    } else {
      currentList = undefined;
      const editable = !fence && !/^#{1,6}(?:[ \t]|$)/.test(content);
      const task = editable && (section.start < 0 || section.date || isGeneralTodo(section));
      section.entries.push({
        kind: "text",
        line: index,
        label,
        time,
        duration,
        indent: Math.min((text.match(/^\s*/)?.[0].length ?? 0) / 2, 3),
        editable,
        schedule: task ? taskSchedule(label, original[index].text, contentStart + offset, section, now) : undefined,
        trailingTime: task ? trailingTime : undefined,
        checked: Boolean(box?.[1].trim()),
        details: "",
        detailsEnd: index + 1,
      });
    }
  }
  if (section.entries.length || section.start >= 0) sections.push(section);
  return sections;
}

function writeCheckbox(row: Line, checked: boolean, listMarker?: string) {
  const indent = row.text.match(/^\s*/)?.[0] ?? "";
  const body = row.text.slice(indent.length);
  const bullet = listPrefix.exec(body)?.[0] ?? "";
  const content = body.slice(bullet.length);
  const box = checkbox.exec(content)?.[0] ?? "";
  const marker = checked ? "[x]" : "[ ]";
  row.text = indent + (listMarker ?? (bullet || "- ")) + marker + (box ? box.slice(3) : " ") + content.slice(box.length);
}

function spaceGroceryChecklist(lines: Line[], items: GroceryItem[], fallbackEnding: string) {
  for (let index = items.length - 1; index >= 0; index--) {
    const { line } = items[index];
    const ending = lines[line].ending || fallbackEnding;
    if (items[index + 1]?.line !== line + 1 && lines[line + 1]?.text.trim()) {
      lines.splice(line + 1, 0, { text: "", ending });
    }
    if (items[index - 1]?.line !== line - 1 && lines[line - 1]?.text.trim()) {
      lines.splice(line, 0, { text: "", ending });
    }
  }
}

function formatGroceryChecklist(lines: Line[], items: GroceryItem[]) {
  for (const { line, checked } of items) writeCheckbox(lines[line], checked, "- ");
  spaceGroceryChecklist(lines, items, lines.find((row) => row.ending)?.ending || "\n");
}

export function setGroceryItemChecks(source: string, checks: ReadonlyMap<number, boolean>): string {
  const entries = parsePlanner(source).flatMap(({ entries }) => entries);
  const lines = splitLines(source);
  // Formatting can add blank lines, so apply changes from the bottom of the file up.
  for (const entry of entries.reverse()) {
    if (entry.kind === "grocery" && entry.items.some(({ line }) => checks.has(line))) {
      formatGroceryChecklist(lines, entry.items.map((item) => ({
        ...item, checked: checks.get(item.line) ?? item.checked,
      })));
    }
  }
  return joinLines(lines);
}

export function setPlannerChecked(source: string, line: number, checked: boolean): string | undefined {
  const entry = parsePlanner(source).flatMap(({ entries }) => entries)
    .find((row) => row.kind === "text"
      ? row.line === line && row.editable
      : row.line === line || row.items.some((item) => item.line === line));
  if (!entry) return;
  const lines = splitLines(source);
  const row = lines[line];
  if (entry.kind === "text") {
    writeCheckbox(row, checked);
  } else if (entry.line === line) {
    if (entry.checked === checked) return source;
    row.text = checked ? row.text.replace(/[ \t]*$/, " <!-- done -->$&") : row.text.replace(groceryDone, "");
    formatGroceryChecklist(lines, entry.items);
  } else {
    formatGroceryChecklist(lines, entry.items.map((item) => item.line === line ? { ...item, checked } : item));
  }
  return joinLines(lines);
}

function replaceLabel(row: Line, body: string) {
  const commentStart = row.text.indexOf("<!--");
  const visible = (commentStart < 0 ? row.text : row.text.slice(0, commentStart)).trimEnd();
  const indent = visible.match(/^[ \t]*/)?.[0] ?? "";
  const afterIndent = visible.slice(indent.length);
  const bullet = listPrefix.exec(afterIndent)?.[0] ?? "";
  const box = checkbox.exec(afterIndent.slice(bullet.length))?.[0] ?? "";
  row.text = indent + bullet + box + body + row.text.slice(visible.length);
}

function taskDetailsRows(details: string | undefined, task: string, ending: string): Line[] {
  if (!details?.trim()) return [];
  const indent = task.match(/^[ \t]*/)?.[0] ?? "";
  const bullet = listPrefix.exec(task.slice(indent.length))?.[0] ?? "";
  const quote = indent + " ".repeat(Math.max(2, bullet.length)) + ">";
  return details.split(/\r\n|\n|\r/).map((line) => ({ text: quote + (line ? " " + line : ""), ending }));
}

export function editPlannerTask(source: string, line: number, fields: TaskFields): string | undefined {
  const entry = parsePlanner(source).flatMap(({ entries }) => entries)
    .find((entry) => entry.line === line && entry.kind === "text" && entry.editable);
  const body = taskLine(fields);
  if (entry?.kind !== "text" || !body) return;
  const lines = splitLines(source);
  const row = lines[line];
  if (fields.label !== entry.label || fields.time !== entry.time || fields.duration !== entry.duration) {
    replaceLabel(row, body);
  }
  if (fields.details !== undefined && fields.details !== entry.details) {
    const ending = row.ending || lines.find((line) => line.ending)?.ending || "\n";
    const notes = taskDetailsRows(fields.details, row.text, ending);
    if (notes.length) row.ending ||= ending;
    lines.splice(line + 1, entry.detailsEnd - line - 1, ...notes);
  }
  return joinLines(lines);
}

export function groceryTimingLine(fields: TaskFields): string | undefined {
  const time = fields.time.trim();
  if (time && startMinutes(time) === undefined) return;
  return taskLine(fields);
}

export function editGroceryTiming(source: string, line: number, { time, duration }: Pick<TaskFields, "time" | "duration">): string | undefined {
  const section = parsePlanner(source).find((section) => section.start < line && line < section.end);
  const entry = section?.entries.find((entry) => entry.line === line);
  if (entry?.kind !== "grocery") return;
  if (time === entry.time && duration === entry.duration) return source;
  const body = groceryTimingLine({ label: entry.label, time, duration });
  if (!body) return;
  const lines = splitLines(source);
  replaceLabel(lines[line], body);
  return joinLines(lines);
}

export function editGroceryItem(source: string, line: number, label: string): string | undefined {
  const entry = parsePlanner(source).flatMap(({ entries }) => entries)
    .find((entry) => entry.kind === "grocery" && entry.items.some((item) => item.line === line));
  const body = editLabel(label);
  if (entry?.kind !== "grocery" || !body) return;
  const lines = splitLines(source);
  replaceLabel(lines[line], body);
  formatGroceryChecklist(lines, entry.items);
  return joinLines(lines);
}

export function addGroceryItem(source: string, listLine: number, label: string): string | undefined {
  const list = parsePlanner(source).flatMap(({ entries }) => entries)
    .find((entry) => entry.kind === "grocery" && entry.line === listLine);
  const body = editLabel(label);
  if (!list || list.kind !== "grocery" || !body) return;
  const lines = splitLines(source);
  const lastItem = list.items.at(-1);
  const after = lastItem?.line ?? list.line;
  const ending = lines[after].ending || lines.find((row) => row.ending)?.ending || "\n";
  const indent = lastItem ? lines[after].text.match(/^[ \t]*/)?.[0] ?? "" : "";
  lines[after].ending ||= ending;
  lines.splice(after + 1, 0, { text: indent + "- [ ] " + body, ending });
  formatGroceryChecklist(lines, [...list.items, { line: after + 1, label: body, checked: false }]);
  return joinLines(lines);
}

function appendToSection(lines: Line[], section: Section, rows: Line[], ending: string) {
  let index = section.end;
  while (index > section.start + 1 && (!lines[index - 1].text.trim() || separator.test(lines[index - 1].text))) index--;
  const gap = { text: "", ending };
  const trailing = lines[index] && lines[index].text.trim() ? [gap] : [];
  const previous = lines[index - 1];
  if (previous) previous.ending ||= ending;
  lines.splice(index, 0, ...(previous ? [gap] : []), ...rows, ...trailing);
}

function appendNewSection(lines: Line[], title: string, rows: Line[], ending: string) {
  const previous = lines.at(-1);
  if (previous?.text) previous.ending ||= ending;
  const gap: Line = { text: "", ending };
  if (previous && !previous.text && !previous.ending) {
    lines.pop();
  }
  if (lines.length && lines.at(-1)?.text.trim()) lines.push(gap);
  lines.push({ text: "## " + title, ending }, gap, ...rows);
}

function insertDatedSection(lines: Line[], date: string, rows: Line[], ending: string, now: Date) {
  const sections = parsePlanner(joinLines(lines), now);
  let previous: Section | undefined;
  for (const section of sections) {
    if (section.date && section.date <= date && (!previous || section.date >= previous.date)) previous = section;
  }
  const title = relativeDayTitles(now)[date] ?? date;
  let index = Math.min(previous?.end ?? sections.find((section) => section.start >= 0)?.start ?? lines.length, lines.length);
  if (previous) {
    while (index > previous.start + 1 && (!lines[index - 1].text.trim() || separator.test(lines[index - 1].text))) index--;
  }
  if (index === lines.length) {
    appendNewSection(lines, title, rows, ending);
    return;
  }
  const gap = { text: "", ending };
  const before = lines[index - 1]?.text.trim() ? [gap] : [];
  const nextHasText = Boolean(lines[index].text.trim());
  const between = rows.length || nextHasText ? [gap] : [];
  const after = rows.length && nextHasText ? [gap] : [];
  lines.splice(index, 0, ...before, { text: "## " + title, ending }, ...between, ...rows, ...after);
}

export function isGeneralTodo(section: Section): boolean {
  return section.kind === "other" && /^general to[ -]?do$/i.test(section.title);
}

export function extractPlannerNote(source: string, line: number, now = new Date()) {
  const section = parsePlanner(source, now).find(({ start }) => start === line);
  if (!section || section.start < 0 || section.date || isGeneralTodo(section)) return;

  const lines = splitLines(source);
  let end = section.end;
  while (end > section.start + 1 && !lines[end - 1].text.trim()) end--;
  const note = joinLines(lines.slice(section.start, end));
  lines.splice(section.start, section.end - section.start);
  return { text: joinLines(lines), note };
}

export function appendArchivedNote(archive: string | undefined, note: string): string {
  const ending = (archive || note).match(/\r\n|\n|\r/)?.[0] ?? "\n";
  const existing = archive || "# Archive" + ending;
  const spacing = existing.endsWith(ending.repeat(2)) ? "" : existing.endsWith(ending) ? ending : ending.repeat(2);
  return existing + spacing + note + (/[\r\n]$/.test(note) ? "" : ending);
}

export function addPlannerNote(source: string, title: string, body: string): string | undefined {
  const name = editLabel(title);
  if (!name) return;
  const lines = splitLines(source);
  const ending = lines.find((line) => line.ending)?.ending || "\n";
  const rows = body.trim() ? splitLines(body.trimEnd()).map(({ text }) => ({ text, ending })) : [];
  appendNewSection(lines, name, rows, ending);
  const text = joinLines(lines);
  const sections = parsePlanner(text);
  const note = sections.at(-1);
  if (sections.length === parsePlanner(source).length + 1 && note?.kind === "other" && !isGeneralTodo(note)) return text;
}

export function addPlannerTask(source: string, location: TaskLocation, fields: TaskFields): string | undefined {
  const body = taskLine(fields);
  if (!body) return;
  const now = new Date();
  const sections = parsePlanner(source, now);
  const section = sections.find((item) => typeof location === "number" ? item.start === location
    : location === "general" ? isGeneralTodo(item) : item.date === location.date);
  const lines = splitLines(source);
  const ending = lines.find((row) => row.ending)?.ending || "\n";
  const rows = [{ text: body, ending }, ...taskDetailsRows(fields.details, body, ending)];
  if (section) {
    appendToSection(lines, section, rows, ending);
  } else if (location === "general") {
    appendNewSection(lines, "general todo", rows, ending);
  } else if (typeof location !== "number" && dateFromKey(location.date)) {
    insertDatedSection(lines, location.date, rows, ending, now);
  } else {
    return;
  }
  return joinLines(lines);
}

function entryBlockEnd(lines: Line[], section: Section, entry: Entry): number {
  if (entry.kind === "grocery") return (entry.items.at(-1)?.line ?? entry.line) + 1;
  const indent = lines[entry.line].text.match(/^\s*/)?.[0].length ?? 0;
  let end = entry.detailsEnd;
  while (end < section.end) {
    const text = lines[end].text;
    if (!text.trim() || hidden.test(text) || separator.test(text) || /^\s*(?:#{1,6}\s|<!--)/.test(text) ||
      (text.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
    end++;
  }
  return end;
}

function startMinutes(time: string): number | undefined {
  if (!time) return;
  const [hours, minutes] = time.toLowerCase().split(/[h:]/).map(Number);
  if (hours < 24 && minutes < 60) return hours * 60 + minutes;
}

function sortDayTasks(lines: Line[], section: Section, ending: string) {
  const slots = [];
  for (let index = 0; index < section.entries.length;) {
    const entry = section.entries[index++];
    const end = entryBlockEnd(lines, section, entry);
    while (section.entries[index]?.line < end) index++;
    const minutes = startMinutes(entry.time);
    if (minutes === undefined || (entry.kind === "text" && !entry.editable)) continue;
    slots.push({ entry, end, minutes, next: section.entries[index], rows: lines.slice(entry.line, end) });
  }

  const sorted = [...slots].sort((a, b) => a.minutes - b.minutes);
  for (let index = slots.length - 1; index >= 0; index--) {
    const slot = slots[index];
    const item = sorted[index];
    if (slot === item) continue;
    const rows = item.rows.slice();
    rows[rows.length - 1] = { ...rows[rows.length - 1], ending: slot.rows[slot.rows.length - 1].ending };

    if (item.entry.kind === "grocery" && slot.next?.kind === "text" && slot.next.editable && !slot.next.time) {
      // An empty grocery block can claim a following bullet even across blank lines.
      const gap = { text: "", ending };
      const nextIsBullet = listPrefix.test(lines[slot.next.line].text.trim());
      const separated = lines.slice(slot.end, slot.next.line).some((row) => separator.test(row.text));
      if (!item.entry.items.length && nextIsBullet && !separated) {
        rows.push(gap, { text: "***", ending });
      }
      if (lines[slot.end]?.text.trim()) rows.push(gap);
    }
    lines.splice(slot.entry.line, slot.end - slot.entry.line, ...rows);
  }
}

export function normalizePlannerDates(source: string, now = new Date()): string {
  let lines = splitLines(source);
  const ending = lines.find((line) => line.ending)?.ending || "\n";
  const today = calendarKey(calendarDay(0, now));
  const titles = relativeDayTitles(now);
  const sections = parsePlanner(source, now);
  const dates = new Set(sections.map(({ date }) => date));
  const moves: Array<{ start: number; end: number }> = [];
  const scheduled = new Map<string, Line[]>();
  for (const section of sections) {
    if (section.date) {
      const line = lines[section.start];
      const header = dayHeading.exec(line.text);
      const title = titles[section.date] ?? section.date;
      line.text = header ? header[1] + title + (header[4] ?? "") + header[5]
        : line.text.replace(datedHeading, (_match, prefix: string) => prefix + title);
    }
    for (const entry of section.entries) {
      normalizeTaskLine(lines[entry.line], entry);
      if (entry.kind !== "text") continue;
      const date = entry.schedule?.date;
      if (!date || section.date === date) continue;
      const rows = lines.slice(entry.line, entry.detailsEnd);
      rows[rows.length - 1].ending ||= ending;
      moves.push({ start: entry.line, end: entry.detailsEnd });
      const existing = scheduled.get(date);
      if (existing) existing.push({ text: "", ending }, ...rows);
      else scheduled.set(date, rows);
    }
  }
  if (moves.length) {
    for (const { start, end } of moves.reverse()) takeRows(lines, start, end);

    const targets = new Map<string, Section>();
    for (const section of parsePlanner(joinLines(lines), now)) {
      if (scheduled.has(section.date) && !targets.has(section.date)) targets.set(section.date, section);
    }
    for (const [date, section] of [...targets].reverse()) {
      appendToSection(lines, section, scheduled.get(date)!, ending);
      scheduled.delete(date);
    }
  }
  for (const [date, rows] of scheduled) insertDatedSection(lines, date, rows, ending, now);
  for (const date of Object.keys(titles)) {
    if (dates.has(date) || scheduled.has(date)) continue;
    const candidate = lines.map((line) => ({ ...line }));
    insertDatedSection(candidate, date, [], ending, now);
    if (parsePlanner(joinLines(candidate), now).some((section) => section.date === date)) lines = candidate;
  }
  for (const section of parsePlanner(joinLines(lines), now).reverse()) {
    const { date, start, end } = section;
    if (!date) continue;
    // Check the raw Markdown so comments and other hidden content keep their date.
    const title = heading.exec(lines[start].text)?.[1].replace(/\s+#+$/, "");
    if (date < today && title === date && lines.slice(start + 1, end).every(({ text }) => !text.trim())) {
      lines.splice(start, end - start);
    } else {
      sortDayTasks(lines, section, ending);
    }
  }
  const entries = parsePlanner(joinLines(lines), now).flatMap((section) => section.entries);
  for (const entry of entries.reverse()) {
    if (entry.kind === "grocery" && entry.items.every(({ line }) => listPrefix.test(lines[line].text.trimStart()))) {
      spaceGroceryChecklist(lines, entry.items, ending);
    }
  }
  return joinLines(lines);
}

export function sectionDestination(section: Section, now = new Date()): ShortcutDestination | undefined {
  if (isGeneralTodo(section)) return "general";
  if (!section.date) return;
  if (section.date === calendarKey(calendarDay(0, now))) return "today";
  if (section.date === calendarKey(calendarDay(1, now))) return "tomorrow";
}

function takeRows(lines: Line[], start: number, end: number): Line[] {
  const rows = lines.splice(start, end - start);
  if (lines[start - 1] && !lines[start - 1].text.trim() && lines[start] && !lines[start].text.trim() && lines[start].ending) {
    lines.splice(start, 1);
  }
  return rows;
}

export function removePlannerItem(source: string, line: number): string | undefined {
  const section = parsePlanner(source).find((candidate) => candidate.entries.some((entry) => entry.line === line));
  if (!section) return;
  const index = section.entries.findIndex((entry) => entry.line === line);
  const entry = section.entries[index];
  if (entry.kind === "text" && !entry.editable) return;
  const start = entry.kind === "grocery" && entry.line === section.start ? entry.items[0]?.line : line;
  if (start === undefined) return;
  const end = entry.kind === "grocery" ? (entry.items.at(-1)?.line ?? line) + 1 : entry.detailsEnd;
  const lines = splitLines(source);
  const previous = section.entries[index - 1];
  const next = end < section.end ? lines[end]?.text.trim() : "";
  takeRows(lines, start, end);
  if (entry.kind === "text" && previous?.kind === "grocery" && next) {
    const ending = lines[start - 1]?.ending || "\n";
    const gap = { text: "", ending };
    const separator = !previous.items.length && listPrefix.test(next);
    const boundary = lines[start - 1]?.text.trim() ? [gap] : [];
    if (separator) boundary.push({ text: "***", ending }, gap);
    lines.splice(start, 0, ...boundary);
  }
  return joinLines(lines);
}

export function movePlannerEntry(source: string, line: number, destination: Destination, now = new Date()): string | undefined {
  const date = destination === "general" ? "" : typeof destination === "object" ? destination.date :
    calendarKey(calendarDay(destination === "today" ? 0 : 1, now));
  if (destination !== "general" && !dateFromKey(date)) return;
  const matchesTarget = (section: Section) => date ? section.date === date : isGeneralTodo(section);
  const sections = parsePlanner(source, now);
  const origin = sections.find((section) => section.entries.some((entry) => entry.line === line));
  if (!origin || line === origin.start) return;
  const entry = origin.entries.find((item) => item.line === line)!;

  const sameSection = matchesTarget(origin);
  if (sameSection && (entry.kind !== "text" || !entry.schedule)) return;
  const lines = splitLines(source);
  normalizeTaskLine(lines[line], entry);
  if (sameSection) return joinLines(lines);
  const ending = lines.find((row) => row.ending)?.ending || "\n";
  const moved = takeRows(lines, line, entryBlockEnd(lines, origin, entry));
  moved[moved.length - 1].ending ||= ending;

  const target = parsePlanner(joinLines(lines), now).find(matchesTarget);
  if (target) {
    appendToSection(lines, target, moved, ending);
  } else if (date) {
    insertDatedSection(lines, date, moved, ending, now);
  } else {
    appendNewSection(lines, "general todo", moved, ending);
  }
  return joinLines(lines);
}
