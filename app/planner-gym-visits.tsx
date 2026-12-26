import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { calendarKey, dateFromKey, type PlannerFile } from "../lib/planner-format";
import type { VisitEdit } from "../lib/planner-visits";

const monthTitle = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeZone: "UTC" });
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

async function requestVisits(url: string, token: string, edit?: VisitEdit) {
  const response = await fetch(url, {
    method: edit ? "POST" : "GET", cache: "no-store", keepalive: !!edit,
    headers: { Authorization: `Bearer ${token}`, ...(edit && { "Content-Type": "application/json" }) },
    body: edit && JSON.stringify(edit), signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 401) return null;
  const data = await response.json() as { dates?: string[] };
  if (!response.ok || !Array.isArray(data.dates)) throw new Error("Gym visits unavailable");
  return new Set(data.dates);
}

// Keep pending writes alive when the user goes back to the agenda or another note.
export function useGymVisits(url: string, token: string, lock: () => void, refresh: PlannerFile | null) {
  const [dates, setDates] = useState<Set<string>>();
  const [readFailed, setReadFailed] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const queue = useRef<VisitEdit[]>([]);
  const generation = useRef(0);
  const confirmed = useRef<Set<string>>(undefined);

  useEffect(() => {
    if (!refresh || queue.current.length) return;
    const read = ++generation.current;
    requestVisits(url, token).then((result) => {
      if (read !== generation.current) return;
      if (!result) return lock();
      confirmed.current = result;
      setDates(result);
      setReadFailed(false);
    }).catch(() => { if (read === generation.current) setReadFailed(true); });
    return () => { generation.current++; };
  }, [url, token, lock, refresh]);

  async function flush() {
    setState("saving");
    try {
      while (queue.current.length) {
        const edit = queue.current[0];
        const saved = await requestVisits(url, token, edit);
        if (!saved) return lock();
        confirmed.current = saved;
        queue.current.shift();
      }
      setDates(confirmed.current);
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  function toggle(date: string) {
    if (!dates || state === "failed") return;
    generation.current++;
    const next = new Set(dates);
    const attended = !next.has(date);
    if (attended) next.add(date);
    else next.delete(date);
    setDates(next);
    queue.current.push({ date, attended });
    if (queue.current.length === 1) void flush();
  }

  function discard() {
    queue.current = [];
    setDates(confirmed.current);
    setState("idle");
  }

  return { dates, toggle, readFailed, state, retry: flush, discard };
}

function monthStart(month: string, offset: number) {
  const date = dateFromKey(month + "-01")!;
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date;
}

type Visits = ReturnType<typeof useGymVisits>;
type GymProps = { today: string; visits: Visits };

function visitCounts(today: string, dates: ReadonlySet<string>) {
  const monday = dateFromKey(today)!;
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const weekStart = calendarKey(monday);
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const counts = { Week: 0, Month: 0, Year: 0, Total: 0 };
  for (const date of dates) {
    if (date > today) continue;
    if (date >= weekStart) counts.Week++;
    if (date.startsWith(month)) counts.Month++;
    if (date.startsWith(year)) counts.Year++;
    counts.Total++;
  }
  return counts;
}

function VisitCount({ month, visits }: { month: string; visits: Visits }) {
  const count = visits.dates && [...visits.dates].filter((key) => key.startsWith(month + "-")).length;
  if (count === undefined) return <output>{visits.readFailed ? "Unavailable" : "Loading…"}</output>;
  return <output aria-live="polite">
    <span aria-hidden="true" />
    <span>{count} {count === 1 ? "visit" : "visits"}</span>
  </output>;
}

export function GymSummary({ today, visits }: GymProps) {
  const logged = visits.dates?.has(today);
  return <>
    <div className="gym-summary">
      {visits.dates ? (
        <dl className="gym-periods" aria-label="Gym visits" aria-live="polite" aria-atomic="true">
          {Object.entries(visitCounts(today, visits.dates)).map(([period, count]) => (
            <div key={period}><dt>{period}</dt><dd>{count}</dd></div>
          ))}
        </dl>
      ) : <output>{visits.readFailed ? "Unavailable" : "Loading…"}</output>}
      <button type="button" className={logged ? "secondary" : "primary"} disabled={!visits.dates || visits.state === "failed"}
        aria-pressed={!!logged} onClick={() => visits.toggle(today)}
        title={logged ? "Remove today’s visit" : "Record today’s visit"}>
        {logged ? <Check size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
        {logged ? "Logged today" : "Went today"}
      </button>
    </div>
    {visits.readFailed && <p className="notice" role="status">Couldn’t refresh gym visits. Tap Refresh to try again.</p>}
  </>;
}

export function GymCalendar({ today, visits }: GymProps) {
  const [selected, setSelected] = useState("");
  const current = today.slice(0, 7);
  const month = selected || current;
  const first = monthStart(month, 0);
  const last = monthStart(month, 1);
  last.setUTCDate(0);
  const offset = (first.getUTCDay() + 6) % 7;
  const { dates, toggle, state } = visits;
  const disabled = !dates || state === "failed";

  function step(offset: number) {
    const next = calendarKey(monthStart(month, offset)).slice(0, 7);
    setSelected(next === current ? "" : next);
  }

  return <section className="gym-calendar" aria-label="Gym visits">
    <div className="gym-month">
      <button type="button" aria-label="Previous month" onClick={() => step(-1)} disabled={month === "0001-01"}>
        <ChevronLeft size={19} aria-hidden="true" />
      </button>
      <h2 aria-live="polite">{monthTitle.format(first)}</h2>
      <button type="button" aria-label="Next month" onClick={() => step(1)} disabled={month >= current}>
        <ChevronRight size={19} aria-hidden="true" />
      </button>
    </div>
    <div className="gym-days">
      {weekdays.map((day) => <span key={day} aria-hidden="true">{day}</span>)}
      {Array.from({ length: last.getUTCDate() }, (_, i) => {
        const key = month + "-" + String(i + 1).padStart(2, "0");
        return <button type="button" key={key} style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
          aria-label={fullDate.format(dateFromKey(key)!)} aria-current={key === today ? "date" : undefined}
          aria-pressed={dates?.has(key) ?? false} disabled={disabled || key > today}
          onClick={() => toggle(key)}>
          <span>{i + 1}</span>
        </button>;
      })}
    </div>
    {month !== current && <div className="gym-summary">
      <VisitCount month={month} visits={visits} />
      <button type="button" className="secondary" onClick={() => setSelected("")}>This month</button>
    </div>}
  </section>;
}
