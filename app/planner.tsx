"use client";

import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Archive, BookOpen, CalendarDays, ChevronLeft, ChevronRight, Dumbbell, FileText, HeartPulse,
  Lightbulb, ListTodo, NotebookPen, Plus, Receipt, RefreshCw,
} from "lucide-react";
import {
  addGroceryItem, addPlannerNote, addPlannerTask, calendarDay, calendarKey, dateFromKey, editGroceryItem, editGroceryTiming, editPlannerTask,
  isGeneralTodo, movePlannerEntry, normalizePlannerDates, parsePlanner, removePlannerItem, setPlannerChecked,
  type Destination, type PlannerFile, type Section, type TaskLocation,
} from "../lib/planner-format";
import { restoreGymExercise } from "../lib/planner-gym";
import { itemFields, PlannerList, type ItemEdit, type ListHandlers } from "./planner-list";
import { GymCalendar, GymSummary, useGymVisits } from "./planner-gym-visits";
import PlannerGymHistory, { useGymHistory } from "./planner-gym-history";

const PlannerNote = lazy(() => import("./planner-note"));
const PlannerCounter = lazy(() => import("./planner-counter"));
const showCounter = false;
const noteIcons = [
  { title: /\b(reimbursements?|receipts?|expenses?|budgets?|finance|invoices?)\b/i, icon: Receipt },
  { title: /\b(gym|fitness|workouts?|weights?|exercises?)\b/i, icon: Dumbbell },
  { title: /\b(health|medical|doctors?)\b/i, icon: HeartPulse },
  { title: /\b(research|ideas?|experiments?|brainstorms?)\b/i, icon: Lightbulb },
  { title: /\b(backlogs?|checklists?|to[ -]?dos?)\b/i, icon: ListTodo },
  { title: /\b(thoughts?|journals?|reflections?)\b/i, icon: NotebookPen },
];

type View = { kind: "calendar" | "notes" | "raw" } | { kind: "space"; id: string };
type Space = { id: string; section: Section; location: TaskLocation };
type InlineDraft = { scope: string; space: Space; base: string; edit: ItemEdit };

function plannerSpaces(sections: Section[]): Space[] {
  const counts = new Map<string, number>();
  return sections.map((section) => {
    const identity = section.date ? "day:" + section.date : isGeneralTodo(section) ? "general" : "note:" + section.title;
    const count = counts.get(identity) ?? 0;
    counts.set(identity, count + 1);
    return { id: identity + ":" + count, section, location: section.start };
  });
}

function emptyCalendarSpace(date = ""): Space {
  const title = date || "general todo";
  return {
    id: date ? "day:" + date + ":0" : "general:0",
    location: date ? { date } : "general",
    section: { title, date, kind: date ? "day" : "other", start: -1, end: 0, entries: [] },
  };
}

function agendaDays(spaces: Space[], visibleDates: string[]) {
  const groups = new Map<string, Space[]>();
  for (const space of spaces) {
    const date = space.section.date;
    if (!date) continue;
    const group = groups.get(date);
    if (group) group.push(space);
    else groups.set(date, [space]);
  }
  for (const date of visibleDates) {
    if (date && !groups.has(date)) groups.set(date, [emptyCalendarSpace(date)]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

function scrollToSection(id: string, pane: HTMLElement | null) {
  const section = document.getElementById(id);
  if (!pane || !section) return;
  const top = pane.scrollTop + section.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollTop = Math.max(0, top - 8);
}

function scrollToDay(pane: HTMLElement | null, key: string, firstDay: string) {
  if (!pane) return;
  if (key === firstDay) pane.scrollTop = 0;
  else scrollToSection("day-" + key, pane);
}

type Edit =
  | { kind: "raw"; text: string }
  | { kind: "archive"; line: number }
  | { kind: "dates" };
type Draft = { text: string; revision: string };
type ListWrite = { text: string; expected: string; batchable: boolean; checksOnly: boolean };
type Recovery = { text: string; message: string; retryRevision?: string };
type ApiResult = { file?: PlannerFile; error?: string };

const prettyDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export const endpoint = "";

async function requestPlanner(token: string, edit?: Edit & { revision: string }) {
  const body = edit && JSON.stringify(edit);
  const response = await fetch(`${endpoint}/api/planner`, edit ? {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body,
    keepalive: new TextEncoder().encode(body).length <= 64 * 1024,
    signal: AbortSignal.timeout(30_000),
  } : { cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
  const result = await response.json().catch(() => ({})) as ApiResult;
  return { status: response.status, result };
}

export default function Planner({ token, lock }: { token: string; lock: () => void }) {
  const [view, setView] = useState<View>({ kind: "calendar" });
  const [showNoteActions, setShowNoteActions] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [inline, setInline] = useState<InlineDraft | null>(null);
  const [file, setFile] = useState<PlannerFile | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newNote, setNewNote] = useState<{ title: string; body: string } | null>(null);
  const [lastRemoval, setLastRemoval] = useState<{ text: string; after: string } | null>(null);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshing, setRefreshing] = useState(true);
  const [counterRefresh, setCounterRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState<Recovery[]>([]);
  const recovery = unsaved.at(-1);
  const listQueue = useRef<ListWrite[]>([]);
  const activeWrite = useRef(false);
  const readSequence = useRef(0);
  const pendingDay = useRef<string | null>(null);
  const openedCalendar = useRef(false);
  const shell = useRef<HTMLElement>(null);
  const pane = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    const planner = shell.current;
    const viewport = window.visualViewport;

    function fitViewport() {
      if (!planner || !viewport) return;
      if (Math.abs(viewport.scale - 1) > .01 || viewport.height <= 0) {
        planner.style.removeProperty("top");
        planner.style.removeProperty("height");
        return;
      }
      planner.style.top = Math.max(0, viewport.offsetTop) + "px";
      planner.style.height = viewport.height + "px";
    }

    fitViewport();
    viewport?.addEventListener("scroll", fitViewport);
    viewport?.addEventListener("resize", fitViewport);
    window.addEventListener("pageshow", fitViewport);
    return () => {
      window.history.scrollRestoration = previous;
      viewport?.removeEventListener("scroll", fitViewport);
      viewport?.removeEventListener("resize", fitViewport);
      window.removeEventListener("pageshow", fitViewport);
    };
  }, []);

  const invalidateReads = useCallback(() => { readSequence.current++; }, []);
  const reload = useCallback(async () => {
    if (activeWrite.current) return;
    const sequence = ++readSequence.current;
    try {
      let { status, result } = await requestPlanner(token);
      if (sequence !== readSequence.current) return;
      if (result.file && normalizePlannerDates(result.file.text) !== result.file.text) {
        try {
          const dates = await requestPlanner(token, { kind: "dates", revision: result.file.revision });
          if (dates.result.file) ({ status, result } = dates);
          else if (sequence === readSequence.current) setError(dates.result.error ?? "Couldn’t sync the planner dates.");
        } catch {
          if (sequence === readSequence.current) setError("Couldn’t sync the planner dates.");
        }
      }
      if (sequence !== readSequence.current) return;
      if (result.file) {
        setFile(result.file);
      } else {
        if (status === 401) lock();
        setError(result.error ?? "Couldn’t load the planner. Try refreshing.");
      }
    } catch {
      if (sequence === readSequence.current) setError("Couldn’t reach GitHub. Try again when you’re online.");
    } finally {
      if (sequence === readSequence.current) setRefreshing(false);
    }
  }, [lock, token]);

  useEffect(() => {
    const initial = window.setTimeout(reload, 0);
    const whenVisible = () => { if (document.visibilityState === "visible") void reload(); };
    const timer = window.setInterval(whenVisible, 30_000);
    document.addEventListener("visibilitychange", whenVisible);
    window.addEventListener("online", whenVisible);
    return () => {
      invalidateReads();
      window.clearTimeout(initial);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", whenVisible);
      window.removeEventListener("online", whenVisible);
    };
  }, [invalidateReads, reload]);

  function beginWrite() {
    if (activeWrite.current) return false;
    activeWrite.current = true;
    invalidateReads();
    setRefreshing(false);
    setSaving(true);
    setError("");
    return true;
  }

  function finishWrite() {
    activeWrite.current = false;
    setSaving(false);
  }

  async function save(edit: Edit, revision: string) {
    if (!beginWrite()) return undefined;
    try {
      const { status, result } = await requestPlanner(token, { ...edit, revision });
      if (result.file) setFile(result.file);
      if (status === 200 && result.file) {
        setReviewed(null);
        return result.file;
      } else if (status === 409 && edit.kind !== "raw") {
        setError("The planner changed. Try your edit again in the updated space.");
      } else {
        if (status === 401) lock();
        setError(result.error ?? "Couldn’t save the edit. Try again when you’re online.");
      }
    } catch {
      setError("Couldn’t confirm the save. Refresh to check whether it went through.");
    } finally {
      finishWrite();
    }
    return undefined;
  }

  const today = calendarKey(calendarDay(0));
  const tomorrow = calendarKey(calendarDay(1));
  const calendar = view.kind === "calendar";
  const day = selectedDay ?? today;
  const date = dateFromKey(day)!;
  const scope = calendar ? "calendar" : view.kind === "space" ? view.id : "";
  const editing = scope && inline?.scope === scope ? inline : null;
  // An acknowledgement changes the revision, but the next open editor still
  // refers to the same lines if the Markdown matches what we rendered.
  const currentText = pendingText ?? file?.text;
  const visible = editing?.base ?? currentText;
  const spaces = useMemo(() => visible ? plannerSpaces(parsePlanner(visible)) : [], [visible]);
  const selected = view.kind === "space" ? spaces.find((space) => space.id === view.id) : undefined;
  const gym = selected?.section.title.toLowerCase() === "gym";
  const visits = useGymVisits(endpoint + "/api/gym-visits", token, lock, gym ? file : null);
  const { history, error: gymError } = useGymHistory(endpoint + "/api/gym", token, lock, gym ? file : null);
  const syncing = saving || visits.state === "saving";

  useEffect(() => {
    if (!saving && !recovery && visits.state === "idle") return;
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [saving, recovery, visits.state]);

  const structuredNote = selected?.section.hasSubheadings &&
    !selected.section.entries.some((entry) => entry.kind === "grocery" && entry.line === selected.section.start);
  const agenda = agendaDays(spaces, [today, tomorrow, day, editing?.space.section.date ?? ""]);
  const firstDay = agenda[0]?.[0];
  const general = spaces.filter(({ section }) => isGeneralTodo(section));
  const notes = spaces.filter(({ section }) => !section.date && !isGeneralTodo(section));
  const latest = Boolean(draft && file && draft.revision !== file.revision);
  const readyToSave = Boolean(draft && file && (!latest || reviewed === file.revision));
  const stale = Boolean(editing && editing.base !== currentText);
  const listBlocked = saving && pendingText === null;
  const label = view.kind === "raw" ? "Raw MD" : selected?.section.title ?? "Notes";
  const SwitchIcon = calendar ? BookOpen : CalendarDays;

  useLayoutEffect(() => {
    if (!calendar || !file) return;
    const jump = pendingDay.current ?? (!openedCalendar.current ? today : null);
    openedCalendar.current = true;
    pendingDay.current = null;
    if (jump) scrollToDay(pane.current, jump, firstDay);
  }, [calendar, day, file, firstDay, today]);

  function navigate(next: View) {
    if (next.kind === "calendar" && (day !== today || firstDay !== today)) pendingDay.current = day;
    setNotice("");
    setShowNoteActions(false);
    setView(next);
    if (pane.current) pane.current.scrollTop = 0;
  }

  function chooseDay(next: string) {
    if (!dateFromKey(next)) return;
    if (next === day) {
      scrollToDay(pane.current, next, firstDay);
      return;
    }
    pendingDay.current = next;
    setSelectedDay(next === today ? null : next);
  }

  function stepDay(offset: number) {
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + offset);
    chooseDay(calendarKey(next));
  }

  async function saveListEdits(base: PlannerFile) {
    const queue = listQueue.current;
    let confirmed = base;
    let failure = "Couldn’t confirm the save. Refresh to check which changes went through.";
    let retry = true;
    try {
      while (queue.length) {
        const next = queue[0];
        if (next.expected !== confirmed.text) {
          const { status, result } = await requestPlanner(token, {
            kind: "raw", text: next.text, revision: confirmed.revision,
          });
          if (result.file) confirmed = result.file;
          if (status !== 200 || !result.file) {
            if (status === 401) lock();
            retry = !result.file && status !== 409;
            if (status === 409) {
              failure = queue.every((write) => write.checksOnly)
                ? "The planner changed on another device. Review the updated checklist and try again."
                : "The planner changed on another device. Review your unsaved changes before editing again.";
            } else if (result.error) failure = result.error;
            break;
          }
          setReviewed(null);
          // Never send a snapshot derived from different server content.
          if (queue.length > 1 && confirmed.text !== next.expected) {
            failure = "The saved planner differs from the preview. Review the remaining changes.";
            retry = false;
            break;
          }
        }
        queue.shift();
      }
    } catch {
      // The server may have committed before the connection failed.
    } finally {
      const last = queue.at(-1);
      if (last && (retry || last.expected !== confirmed.text)) {
        const retryRevision = retry && last.expected !== confirmed.text ? confirmed.revision : undefined;
        setUnsaved((copies) => [...copies, { text: last.expected, message: failure, retryRevision }]);
        setLastRemoval(null);
      }
      queue.length = 0;
      setFile(confirmed);
      setPendingText(null);
      finishWrite();
    }
  }

  function queueListEdit(text: string | undefined, kind: "edit" | "check" | "done" = "edit") {
    if (!file || currentText === undefined) return false;
    if (text === undefined) {
      setError("This edit couldn’t be applied. Check the item and try again.");
      return false;
    }
    const expected = normalizePlannerDates(text);
    if (expected === currentText) return true;
    const queue = listQueue.current;
    const start = !queue.length;
    if (start && !beginWrite()) return false;

    // Only replace unsent calendar/checklist snapshots. Keep each note edit
    // separate so intermediate gym measurements still make it into history.
    const batchable = calendar || kind === "check";
    const previous = queue.at(-1);
    const merge = queue.length > 1 && batchable && previous?.batchable;
    const checksOnly = kind === "check" && (!merge || previous.checksOnly);
    if (merge) queue.pop();
    queue.push({ text, expected, batchable, checksOnly });
    setPendingText(expected);
    setLastRemoval(kind === "done" ? { text: currentText, after: expected } : null);
    if (start) void saveListEdits(file);
    return true;
  }

  function submitInline() {
    if (!editing || stale) return;
    const { edit, base } = editing;
    let text: string | undefined;
    switch (edit.kind) {
      case "task": text = editPlannerTask(base, edit.line, itemFields(edit)); break;
      case "add-task": text = addPlannerTask(base, editing.space.location, itemFields(edit)); break;
      case "grocery-timing": text = editGroceryTiming(base, edit.line, edit.fields); break;
      case "grocery": text = editGroceryItem(base, edit.line, edit.fields.label); break;
      case "add-grocery": text = addGroceryItem(base, edit.line, edit.fields.label); break;
    }
    if (queueListEdit(text)) setInline(null);
  }

  function moveItem(line: number, destination: Destination) {
    if (currentText === undefined || !queueListEdit(movePlannerEntry(currentText, line, destination)) || !calendar) return;
    if (destination === "general") {
      scrollToSection("general-agenda", pane.current);
    } else {
      chooseDay(typeof destination === "object" ? destination.date : destination === "today" ? today : tomorrow);
    }
  }

  async function createNote() {
    if (!file || !newNote) return;
    const text = addPlannerNote(file.text, newNote.title, newNote.body);
    const created = text && plannerSpaces(parsePlanner(text)).at(-1);
    if (!text || !created) {
      setError("Choose a Notes title and use ### for any headings within the note.");
      return;
    }
    if (await save({ kind: "raw", text }, file.revision)) {
      setNewNote(null);
      navigate({ kind: "space", id: created.id });
    }
  }

  async function archiveNote(section: Section) {
    setNotice("");
    if (!file || !await save({ kind: "archive", line: section.start }, file.revision)) return;
    if (view.kind !== "notes") navigate({ kind: "notes" });
    setNotice(`Archived ${section.title} to archive.md.`);
  }

  const undo = lastRemoval && currentText === lastRemoval.after ? lastRemoval : null;

  function dismissRecovery() {
    setUnsaved((copies) => copies.slice(0, -1));
  }

  const listActions: ListHandlers = {
    stale,
    change: (field, value) => setInline((current) => current && ({
      ...current, edit: { ...current.edit, fields: { ...current.edit.fields, [field]: value } },
    })),
    submit: submitInline,
    cancel: () => { setInline(null); setError(""); },
    toggle: (line, checked) => {
      if (currentText !== undefined) queueListEdit(setPlannerChecked(currentText, line, checked), "check");
    },
    done: (line) => {
      if (currentText !== undefined) queueListEdit(removePlannerItem(currentText, line), "done");
    },
    move: moveItem,
  };

  function renderSpace(space: Space) {
    const active = editing?.space.id === space.id;
    return <PlannerList key={space.id} section={space.section} handlers={listActions}
      gymStarts={gym && !gymError ? history?.starts : undefined}
      showActions={!space.section.noteHeadings || showNoteActions}
      blocked={listBlocked || Boolean(editing && !active)}
      editor={active ? editing.edit : null}
      start={(edit) => {
        if (currentText === undefined) return;
        setError("");
        setInline({ scope, space, base: currentText, edit });
      }} />;
  }

  return <main className="planner" ref={shell}>
    <header className="planner-header">
      <div className="topbar">
        <button type="button" className="refresh view-switch" onClick={() => navigate({ kind: calendar ? "notes" : "calendar" })}>
          <SwitchIcon size={17} aria-hidden="true" /> {calendar ? "Notes" : "Calendar"}
        </button>
        <div className="top-actions">
          <button type="button" className="refresh sync-action"
            aria-label={syncing ? "Saving planner" : refreshing ? "Refreshing planner" : "Refresh planner from GitHub"}
            onClick={() => {
              setError("");
              if (showCounter && view.kind === "notes") setCounterRefresh((n) => n + 1);
              setRefreshing(true);
              void reload();
            }} disabled={refreshing || syncing}>
            <RefreshCw size={16} aria-hidden="true" className={refreshing || syncing ? "spin" : ""} />
            <span>{syncing ? "Saving…" : refreshing ? "Refreshing…" : "Refresh"}</span>
          </button>
          <button type="button" className="refresh" onClick={lock} disabled={syncing || visits.state === "failed"}>Sign out</button>
        </div>
      </div>
      {calendar && <div className="calendar-controls" role="group" aria-label="Calendar date">
        <button type="button" aria-label="Previous day" onClick={() => stepDay(-1)}><ChevronLeft size={19} /></button>
        <input type="date" aria-label="Choose date" value={day}
          onInput={(event) => chooseDay(event.currentTarget.value)}
          onChange={(event) => chooseDay(event.currentTarget.value)} />
        <button type="button" aria-label="Next day" onClick={() => stepDay(1)}><ChevronRight size={19} /></button>
        <button type="button" className="jump-today" onClick={() => chooseDay(today)}>Today</button>
      </div>}
      {visits.state === "failed" && <div className="notice recovery" role="alert">
        <span>Couldn’t confirm gym visits.</span>
        <button type="button" className="retry" onClick={visits.retry}>Retry</button>
        <button type="button" className="retry" onClick={visits.discard}>Discard</button>
      </div>}
      {recovery && <div className="notice recovery" role="alert">
        <div>
          <span>{recovery.message}</span>
          <details>
            <summary>View unsaved copy{unsaved.length > 1 && ` (${unsaved.length} remaining)`}</summary>
            <textarea readOnly aria-label="Unsaved Markdown" value={recovery.text} rows={5} />
          </details>
        </div>
        {recovery.retryRevision && recovery.retryRevision === file?.revision && !saving && !editing &&
          <button type="button" className="retry" onClick={() => {
            if (queueListEdit(recovery.text)) dismissRecovery();
          }}>Retry</button>}
        <button type="button" aria-label="Dismiss unsaved copy" onClick={dismissRecovery}>×</button>
      </div>}
    </header>

    <section className={calendar ? "panel calendar-panel" : "panel"} id="planner-panel" ref={pane} tabIndex={0}
      aria-label={calendar ? "Calendar" : undefined} aria-labelledby={calendar ? undefined : "view-title"}>
      <div className="planner-content">
        {!calendar && <div className={view.kind === "notes" ? "view-header notes-header" : "view-header"}>
          {(view.kind === "space" || view.kind === "raw") && <div className="note-nav">
            <button type="button" className="notes-back text-action" onClick={() => navigate({ kind: "notes" })}>
              <ChevronLeft size={17} aria-hidden="true" /> All notes
            </button>
            {!structuredNote && selected?.section.noteHeadings && <button type="button" className="text-action"
              onClick={() => setShowNoteActions((shown) => !shown)}>
              {showNoteActions ? "Hide actions" : "Show actions"}
            </button>}
          </div>}
          {selected ? <div className="note-heading">
            <h1 id="view-title">{label}</h1>
            <div className="note-actions">
              {structuredNote && <button type="button" className="text-action" onClick={() => navigate({ kind: "raw" })}>
                Edit Markdown
              </button>}
              {selected.section.start >= 0 && <button type="button" className="text-action" disabled={saving || !!editing}
                onClick={() => void archiveNote(selected.section)}>
                Archive
              </button>}
            </div>
          </div> : <h1 id="view-title">{label}</h1>}
          {file && view.kind === "notes" && !newNote &&
            <button type="button" className="add-item" aria-label="Add note" disabled={saving}
              onClick={() => { setError(""); setNewNote({ title: "", body: "" }); }}>
              <Plus size={18} aria-hidden="true" />
            </button>}
        </div>}

        {gym && <GymSummary today={today} visits={visits} />}
        {gym && gymError && <p className="notice" role="status">{gymError} Tap Refresh to try again.</p>}
        {error && <div className="notice" role="status">
          <span>{error}</span>
          {file && <button aria-label="Dismiss message" onClick={() => setError("")}>×</button>}
        </div>}
        {notice && <p className="notice" role="status">{notice}</p>}
        {!file && !error && <p className="empty" role="status">Loading planner…</p>}

        {file && view.kind === "raw" && <div className="editor">
          {latest && <div className="review">
            <p>Your laptop or another tab updated the file while you were editing.</p>
            <details>
              <summary>Review latest Markdown</summary>
              <pre>{file.text}</pre>
              <button type="button" className="secondary" onClick={() => setReviewed(file.revision)}>I’ve reviewed it</button>
            </details>
          </div>}
          <textarea aria-label="Planner Markdown" value={draft?.text ?? currentText} spellCheck={false}
            autoCapitalize="off" autoCorrect="off" disabled={saving}
            onChange={(event) => setDraft({ text: event.target.value, revision: draft?.revision ?? file.revision })} />
          <div className="editor-actions">
            {draft && <button className="secondary" disabled={saving} onClick={() => { setDraft(null); setReviewed(null); setError(""); }}>Reset draft</button>}
            <button className="primary" disabled={!readyToSave || saving}
              onClick={async () => {
                if (draft && await save({ kind: "raw", text: draft.text }, file.revision)) setDraft(null);
              }}>
              {saving ? "Saving…" : "Save Markdown"}
            </button>
          </div>
        </div>}

        {file && view.kind === "notes" && newNote &&
          <form className="item-form" aria-label="New note"
            onSubmit={(event) => { event.preventDefault(); void createNote(); }}>
            <label>
              <span>Title</span>
              <input value={newNote.title} autoFocus required disabled={saving}
                onChange={(event) => setNewNote({ ...newNote, title: event.target.value })} />
            </label>
            <label>
              <span>Note text</span>
              <textarea value={newNote.body} rows={4} placeholder="Optional" disabled={saving}
                onChange={(event) => setNewNote({ ...newNote, body: event.target.value })} />
            </label>
            <div className="item-form-actions">
              <button type="button" className="text-action" disabled={saving}
                onClick={() => { setNewNote(null); setError(""); }}>Cancel</button>
              <button type="submit" className="primary" disabled={saving || !newNote.title.trim()}>
                {saving ? "Saving…" : "Create note"}
              </button>
            </div>
          </form>}
        {file && view.kind === "notes" && <div className="spaces">
          {showCounter && <Suspense fallback={<p className="empty" role="status">Loading counter…</p>}>
            <PlannerCounter endpoint={endpoint} token={token} refresh={counterRefresh} lock={lock} />
          </Suspense>}
          {notes.map(({ id, section }) => {
            const Icon = noteIcons.find(({ title }) => title.test(section.title))?.icon ?? BookOpen;
            return <div className="note-row" key={id}>
              <button type="button" className="space-link" onClick={() => navigate({ kind: "space", id })}>
                <Icon size={20} aria-hidden="true" /><span>{section.title}</span>
              </button>
              {section.start >= 0 && <button type="button" className="note-archive" aria-label={`Archive ${section.title}`}
                title="Archive" disabled={saving} onClick={() => void archiveNote(section)}>
                <Archive size={18} aria-hidden="true" />
              </button>}
            </div>;
          })}
          <button type="button" className="space-link" onClick={() => navigate({ kind: "raw" })}>
            <FileText size={20} aria-hidden="true" /><span>Raw MD</span>
            {draft && <span className="draft-indicator" aria-label="Unsaved draft" />}
          </button>
        </div>}

        {stale && <p className="notice" role="status">
          This list changed while you were editing. Copy your unsaved text, then cancel to see the latest version.
        </p>}
        {file && calendar && <>
          <div className="agenda" aria-label="Scheduled tasks">
            {agenda.map(([key, groups]) => {
              const formatted = prettyDate.format(dateFromKey(key)!);
              const relative = key === today ? "Today" : key === tomorrow ? "Tomorrow" : "";
              return <section key={key} className="agenda-day" id={"day-" + key} aria-labelledby={"agenda-title-" + key}>
                <h2 id={"agenda-title-" + key}>{relative || formatted}</h2>
                {relative && <p className="view-meta">{formatted}</p>}
                {groups.map(renderSpace)}
              </section>;
            })}
          </div>
          <section className="general-todo" id="general-agenda" aria-labelledby="general-title">
            <h2 id="general-title">General Todo</h2>
            {(general.length ? general : [emptyCalendarSpace()]).map(renderSpace)}
          </section>
        </>}
        {selected && (structuredNote && visible ?
          <Suspense fallback={<p className="empty" role="status">Loading note…</p>}>
            <PlannerNote
              markdown={visible.split(/\r\n|\n|\r/).slice(selected.section.start + 1, selected.section.end).join("\n")}
            />
          </Suspense> : renderSpace(selected))}
        {file && gym && !gymError &&
          <PlannerGymHistory history={history} revision={file.revision}
            section={selected.section} blocked={saving || !!editing}
            restore={(item) => queueListEdit(restoreGymExercise(file.text, item))} />}
        {gym && <GymCalendar today={today} visits={visits} />}
        {file && view.kind === "space" && !selected &&
          <p className="empty">This space has been renamed or removed. Open All notes to see the current spaces.</p>}
      </div>
    </section>

    {undo && <div className="removal-message" role="status">
      <span>Item removed</span>
      <button type="button" className="text-action" disabled={listBlocked || !!editing}
        onClick={() => queueListEdit(undo.text)}>Undo</button>
      <button type="button" className="text-action" aria-label="Dismiss undo" onClick={() => setLastRemoval(null)}>×</button>
    </div>}
  </main>;
}
