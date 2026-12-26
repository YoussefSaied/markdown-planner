import { useState } from "react";
import { Clock3, Plus, ShoppingBag, X } from "lucide-react";
import { exerciseLabel, exerciseParts, exerciseProgress, type gymStartingValues } from "../lib/planner-gym";
import { orderGymExercises } from "../lib/planner-gym-order";
import { dateFromKey, groceryTimingLine, moveTargets, sectionDestination, taskLine, type Destination, type Entry, type Section, type TaskFields } from "../lib/planner-format";

type Field = keyof TaskFields | "value";
export type ItemEdit = {
  kind: "task" | "add-task" | "grocery" | "add-grocery" | "grocery-timing";
  line: number;
  focus: Field;
  fields: TaskFields & { value?: string };
  originalLabel?: string;
};
export type ListHandlers = {
  stale: boolean;
  change: (field: Field, value: string) => void;
  submit: () => void;
  cancel: () => void;
  toggle: (line: number, checked: boolean) => void;
  done: (line: number) => void;
  move: (line: number, destination: Destination) => void;
};
type SpaceActions = {
  blocked: boolean;
  editor: ItemEdit | null;
  start: (edit: ItemEdit) => void;
};
type ListActions = ListHandlers & SpaceActions;

const emptyFields: TaskFields = { label: "", time: "", duration: "" };

function Move({ section, line, actions }: { section: Section; line: number; actions: ListActions }) {
  const [date, setDate] = useState("");
  const origin = sectionDestination(section);
  const disabled = actions.blocked || !!actions.editor;

  function select(element: HTMLElement, destination: Destination) {
    element.closest("details")?.removeAttribute("open");
    setDate("");
    actions.move(line, destination);
  }

  return <details className="move">
    <summary>Move</summary>
    <div className="move-options">
      {moveTargets.filter((target) => target.id !== origin).map((target) => (
        <button type="button" key={target.id} disabled={disabled}
          onClick={(event) => select(event.currentTarget, target.id)}>
          {target.label}
        </button>
      ))}
      <form className="move-date" onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && date !== section.date && dateFromKey(date)) select(event.currentTarget, { date });
      }}>
        <label>
          <span>Schedule date</span>
          <input type="date" value={date} disabled={disabled}
            onInput={(event) => setDate(event.currentTarget.value)}
            onChange={(event) => setDate(event.currentTarget.value)} />
        </label>
        <button type="submit" disabled={disabled || date === section.date || !dateFromKey(date)}>Schedule</button>
      </form>
    </div>
  </details>;
}

export function itemFields({ fields, originalLabel }: ItemEdit): TaskFields {
  if (fields.value === undefined) return fields;
  const { label, value, ...rest } = fields;
  if (originalLabel) {
    const original = exerciseParts(originalLabel);
    if (label === original.exercise && value === original.value) return { ...rest, label: originalLabel };
  }
  return { ...rest, label: exerciseLabel(label, value) ?? "" };
}

function ItemForm({ actions }: { actions: ListActions }) {
  const { editor, blocked, stale } = actions;
  if (!editor) return null;
  const { fields, focus, kind } = editor;
  const task = kind === "task" || kind === "add-task";
  const timing = kind === "grocery-timing";
  const adding = kind.startsWith("add-");
  const gym = fields.value !== undefined;
  const valid = (timing ? groceryTimingLine(fields) : taskLine(itemFields(editor))) !== undefined;
  return <form className="item-form" aria-label={timing ? `Edit ${fields.label} timing` : adding ? "Add item" : "Edit item"}
    onSubmit={(event) => { event.preventDefault(); if (valid && !blocked && !stale) actions.submit(); }}>
    {gym ? <div className="exercise-inputs">
      <label><span>Exercise</span>
        <input value={fields.label} onChange={(event) => actions.change("label", event.target.value)}
          autoFocus={focus === "label"} disabled={blocked} placeholder="Exercise name" autoComplete="off" required />
      </label>
      <label><span>Value</span>
        <input value={fields.value} onChange={(event) => actions.change("value", event.target.value)}
          autoFocus={focus === "value"} onFocus={(event) => event.currentTarget.select()}
          disabled={blocked} placeholder="e.g. 40" inputMode="decimal" autoComplete="off" />
      </label>
    </div> : !timing && <label>
      <span>{task ? "Task" : "Item"}</span>
      <input value={fields.label} onChange={(event) => actions.change("label", event.target.value)}
        autoFocus={focus === "label"} disabled={blocked} placeholder={task ? "Task name" : "Item name"}
        autoComplete="off" required />
    </label>}
    {(timing || (task && !gym)) && <div className="item-metadata">
      <label><span>Start time</span>
        <input value={fields.time} onChange={(event) => actions.change("time", event.target.value)}
          autoFocus={focus === "time"} disabled={blocked} placeholder="13h" autoComplete="off" />
      </label>
      <label><span>Duration</span>
        <input value={fields.duration} onChange={(event) => actions.change("duration", event.target.value)}
          autoFocus={focus === "duration"} disabled={blocked} placeholder={timing ? "45m" : "4h"} autoComplete="off" />
      </label>
    </div>}
    {task && <label>
      <span>Details</span>
      <textarea value={fields.details ?? ""} onChange={(event) => actions.change("details", event.target.value)}
        autoFocus={focus === "details"} disabled={blocked} rows={3} placeholder="Add a note" />
    </label>}
    {!valid && fields.label.trim() && <p className="form-note">{timing ?
      "Try a start time like 13h30 and a duration like 45m." : gym ?
      "Enter an exercise name and a number such as 40 or 42.5 kg." :
      "Use one line for the name. For time and duration, try 13h and 4h."}</p>}
    <div className="item-form-actions">
      <button type="button" className="text-action" onClick={actions.cancel} disabled={blocked}>Cancel</button>
      <button type="submit" className="primary" disabled={!valid || stale || blocked}>
        {adding ? "Add" : "Save"}
      </button>
    </div>
  </form>;
}

function AddItem({ actions, kind, line, gym }: { actions: ListActions; kind: "add-task" | "add-grocery"; line: number; gym?: boolean }) {
  if (actions.editor?.kind === kind && actions.editor.line === line) return <ItemForm actions={actions} />;
  return <button type="button" className="add-item" aria-label="Add item" disabled={actions.blocked || !!actions.editor}
    onClick={() => actions.start({ kind, line, focus: "label", fields: gym ? { ...emptyFields, value: "" } : emptyFields })}>
    <Plus size={18} aria-hidden="true" />
  </button>;
}

function DoneToggle({ label, line, checked, actions }: { label: string; line: number; checked: boolean; actions: ListActions }) {
  return <button type="button" className="done-toggle"
    aria-label={checked ? `Undo completion for ${label}` : `Mark ${label} done`}
    onClick={() => checked ? actions.toggle(line, false) : actions.done(line)} disabled={actions.blocked || !!actions.editor}>
    {checked ? "Undo" : "Done"}
  </button>;
}

type Grocery = Extract<Entry, { kind: "grocery" }>;

function Checklist({ entry, actions, children }: {
  entry: Grocery;
  actions: ListActions;
  children?: React.ReactNode;
}) {
  return <div className="grocery-items">
    {entry.items.map((item) => actions.editor?.kind === "grocery" && actions.editor.line === item.line ?
      <ItemForm key={item.line} actions={actions} /> :
      <div className="grocery-item" key={item.line}>
        <input type="checkbox" aria-label={item.label} checked={item.checked}
          disabled={actions.blocked || !!actions.editor}
          onChange={(event) => actions.toggle(item.line, event.target.checked)} />
        <button type="button" className="field grocery-label" disabled={actions.blocked || !!actions.editor}
          onClick={() => actions.start({
            kind: "grocery", line: item.line, focus: "label",
            fields: { ...emptyFields, label: item.label },
          })}>
          {item.label}
        </button>
      </div>
    )}
    <div className="grocery-actions">
      <AddItem actions={actions} kind="add-grocery" line={entry.line} />
      {children}
    </div>
  </div>;
}

function TaskTiming({ entry, edit, disabled, grouped }: {
  entry: Entry; edit: (field: "time" | "duration") => void; disabled: boolean; grouped?: boolean;
}) {
  const store = entry.kind === "grocery";
  const name = store ? entry.name : entry.label;
  if (!entry.time && !entry.duration && !store) return null;
  return <div className="task-timing">
    {(entry.time || store) && <button type="button" className="field time" aria-label={`Edit start time for ${name}`}
      onClick={() => edit("time")} disabled={disabled}>{entry.time || "Time"}</button>}
    {(entry.duration || store) && <button type="button" className="field duration" aria-label={`Edit duration for ${name}`}
      onClick={() => edit("duration")} disabled={disabled}>
      <Clock3 size={14} aria-hidden="true" />
      <span>{grouped ? entry.duration.replace(/(\d)([a-z]{2,})/gi, "$1 $2") : entry.duration || "—"}</span>
    </button>}
  </div>;
}

function GroceryRow({ entry, section, actions, gym }: {
  entry: Grocery; section: Section; actions: ListActions; gym: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { editor } = actions;
  const editingTime = editor?.kind === "grocery-timing" && editor.line === entry.line;
  const editingList = (editor?.kind === "add-grocery" && editor.line === entry.line) ||
    (editor?.kind === "grocery" && entry.items.some((item) => item.line === editor.line));
  const edit = (focus: "time" | "duration") => actions.start({
    kind: "grocery-timing", line: entry.line, focus,
    fields: { label: entry.name, time: entry.time, duration: entry.duration },
  });
  return <div className={entry.checked ? "grocery completed" : "grocery"}>
    <div className="schedule-row">
      <button type="button" className="store-title" aria-expanded={open || editingList}
        disabled={editingList} onClick={() => setOpen(!open)}>
        <strong>{entry.name}<ShoppingBag className="store-icon" size={16} aria-hidden="true" /></strong>
        <span className="store-count">
          {entry.items.filter((item) => item.checked).length}/{entry.items.length} checked
          <span className="chevron" aria-hidden="true" />
        </span>
      </button>
      <TaskTiming entry={entry} edit={edit} disabled={actions.blocked || !!editor} />
      {!gym && <div className="row-actions">
        <Move section={section} line={entry.line} actions={actions} />
        <DoneToggle label={entry.name} line={entry.line} checked={entry.checked} actions={actions} />
      </div>}
    </div>
    {editingTime && <ItemForm actions={actions} />}
    {(open || editingList) && <Checklist entry={entry} actions={actions} />}
  </div>;
}

type PlannerListProps = SpaceActions & {
  section: Section; handlers: ListHandlers; showActions: boolean;
  gymStarts?: ReturnType<typeof gymStartingValues>;
};

export function PlannerList({ section, handlers, showActions, gymStarts, ...local }: PlannerListProps) {
  const actions = { ...handlers, ...local };
  const dedicatedList = section.entries.some((entry) => entry.kind === "grocery" && entry.line === section.start);
  const headings = section.noteHeadings;
  const gym = section.title.toLowerCase() === "gym";
  function renderRows(entries: Entry[]) {
    // Keep the checklist open when a new start time reorders the day.
    const trips = new Map<string, number>();
    const rows = gym ? orderGymExercises(entries) : entries;
    return rows.map((entry) => {
      if (entry.kind === "grocery") {
        if (entry.line === section.start) {
          return <Checklist key={entry.line} entry={entry} actions={actions}>
            {(entry.checked || entry.items.length > 0) &&
              <DoneToggle label={entry.name} line={entry.line} checked={entry.checked} actions={actions} />}
          </Checklist>;
        }
        const occurrence = trips.get(entry.name) ?? 0;
        trips.set(entry.name, occurrence + 1);
        return <GroceryRow key={`${entry.name}-${occurrence}`} entry={entry} section={section} actions={actions} gym={gym} />;
      }
      if (actions.editor?.kind === "task" && actions.editor.line === entry.line) {
        return <ItemForm key={entry.line} actions={actions} />;
      }

      const disabled = actions.blocked || !!actions.editor;
      if (gym && entry.editable) {
        const { exercise, value } = exerciseParts(entry.label);
        const progress = gymStarts && exerciseProgress(gymStarts, entry.label);
        const percent = progress && `${progress.percent > 0 ? "+" : ""}${progress.percent}%`;
        const description = progress && `${exercise} · ${percent} since the first recorded value of ${progress.first}`;
        const editExercise = (focus: Field) => actions.start({
          kind: "task", line: entry.line, focus, originalLabel: entry.label,
          fields: { label: exercise, value, time: entry.time, duration: entry.duration, details: entry.details },
        });
        return <div className="exercise-row" key={entry.line}>
          <button type="button" className="field exercise-name" disabled={disabled} onClick={() => editExercise("label")}>
            {exercise}
          </button>
          <span className="exercise-progress" data-direction={progress && Math.sign(progress.percent)}
            title={description} id={`progress-${entry.line}`}>
            {percent ?? "—"}
            {progress && <span className="visually-hidden"> since the first recorded value of {progress.first}</span>}
          </span>
          <button type="button" className="field exercise-value" disabled={disabled}
            aria-describedby={progress ? `progress-${entry.line}` : undefined}
            aria-label={`Edit value for ${exercise}, ${value || "no value"}`} onClick={() => editExercise("value")}>
            {value || "—"}
          </button>
          <button type="button" className="exercise-remove" aria-label={`Remove ${exercise}`} title="Remove exercise"
            disabled={disabled} onClick={() => actions.done(entry.line)}>
            <X size={17} aria-hidden="true" />
          </button>
          {entry.details.trim() && <button type="button" className="field exercise-details" disabled={disabled}
            aria-label={`Edit details for ${exercise}`} onClick={() => editExercise("details")}>{entry.details}</button>}
        </div>;
      }
      const edit = (focus: Field) => actions.start({
        kind: "task", line: entry.line, focus,
        fields: { label: entry.label, time: entry.time, duration: entry.duration, details: entry.details },
      });
      const labelStyle = { paddingInlineStart: `min(${entry.indent}rem, 25%)` };
      return <div className={entry.checked ? "schedule-row row completed" : "schedule-row row"} key={entry.line}>
        {entry.editable ?
          <button type="button" className="field task-label" style={labelStyle} onClick={() => edit("label")} disabled={disabled}>
            {entry.label}
          </button> : <span className="task-label" style={labelStyle}>{entry.label}</span>}
        <TaskTiming entry={entry} edit={edit} disabled={disabled} grouped={!!headings} />
        {!gym && showActions && <div className="row-actions">
          <Move section={section} line={entry.line} actions={actions} />
          {entry.editable && <DoneToggle label={entry.label} line={entry.line} checked={entry.checked} actions={actions} />}
        </div>}
        {entry.details.trim() && <button type="button" className="field task-details" style={labelStyle}
          aria-label={`Edit details for ${entry.label}`} onClick={() => edit("details")} disabled={disabled}>
          {entry.details}
        </button>}
      </div>;
    });
  }

  return <div className={headings ? "rows grouped-note" : "rows"}>
    {gym && section.entries.some((entry) => entry.kind === "text" && entry.editable) &&
      <div className="exercise-head" aria-hidden="true">
        <span>Exercise</span><span>Since start</span><span>Now</span>
      </div>}
    {headings ? <>
      {renderRows(section.entries.slice(0, headings[0].firstEntry))}
      {headings.map(({ line, firstEntry, title, date }, index) => (
        <section className="note-group" key={line} aria-labelledby={`caption-${line}`}>
          <h2 id={`caption-${line}`}>{title} <span>{date}</span></h2>
          {renderRows(section.entries.slice(firstEntry, headings[index + 1]?.firstEntry))}
        </section>
      ))}
    </> : renderRows(section.entries)}
    {!dedicatedList && <AddItem actions={actions} kind="add-task" line={section.start} gym={gym} />}
  </div>;
}
