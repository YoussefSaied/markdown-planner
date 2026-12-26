import { useEffect, useState } from "react";
import type { PlannerFile, Section } from "../lib/planner-format";
import { gymStartingValues, recoverableExercises, type GymChange, type RemovedExercise } from "../lib/planner-gym";

type History = {
  revision: string; changes: GymChange[]; removed: RemovedExercise[];
  starts: ReturnType<typeof gymStartingValues>;
};

export function useGymHistory(url: string, token: string, lock: () => void, file: PlannerFile | null) {
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) return;
    const { revision, text } = file;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, {
          cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        const result = await response.json() as { changes?: GymChange[]; removed?: RemovedExercise[]; error?: string };
        if (controller.signal.aborted) return;
        if (response.status === 401) return lock();
        if (!response.ok || !Array.isArray(result.changes)) {
          setError(result.error ?? "Couldn’t load gym history.");
          return;
        }
        setHistory({ revision, changes: result.changes, removed: result.removed ?? [],
          starts: gymStartingValues(text, result.changes) });
        setError("");
      } catch {
        if (!controller.signal.aborted) setError("Couldn’t load gym history.");
      }
    }
    void load();
    return () => controller.abort();
  }, [url, token, file, lock]);
  return { history, error };
}

export default function PlannerGymHistory({ history, revision, section, blocked, restore }: {
  history?: History; revision: string;
  section: Section; blocked: boolean; restore: (item: RemovedExercise) => void;
}) {
  const changes = history?.changes;
  const removed = recoverableExercises(section, history?.removed ?? []);
  return <details className="gym-history">
    <summary>Gym history</summary>
    {history?.revision !== revision && <p className="empty" role="status">Loading gym history…</p>}
    {removed.length > 0 && <div className="removed-exercises">
      <h3>Removed exercises</h3>
      {removed.map((item) => <div key={item.exercise} className="removed-exercise">
        <div>{item.exercise}<time dateTime={item.date}>Removed {item.date}</time></div>
        <span>{item.value}</span>
        <button type="button" className="text-action" aria-label={`Restore ${item.exercise}`}
          disabled={blocked || history?.revision !== revision} onClick={() => restore(item)}>Restore</button>
      </div>)}
    </div>}
    {changes?.length === 0 && !removed.length && <p className="empty">No gym history yet.</p>}
    {!!changes?.length && <table aria-label="Gym measurement changes">
      <thead><tr><th scope="col">Date</th><th scope="col">Exercise</th><th scope="col">Previous</th><th scope="col">New</th></tr></thead>
      <tbody>{changes.map(({ date, exercise, previous, value }, index) =>
        <tr key={index}><td><time dateTime={date}>{date}</time></td><td>{exercise}</td><td>{previous}</td><td>{value}</td></tr>,
      )}</tbody>
    </table>}
  </details>;
}
