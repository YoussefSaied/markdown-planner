import { useEffect, useRef, useState } from "react";
import { Hash, Plus } from "lucide-react";
import { counterDay, counterTarget, type CounterState } from "../lib/planner-counter";

type CounterReply = { counter?: CounterState; error?: string };

function elapsed(from: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(from)) / 60_000));
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

export default function PlannerCounter({ endpoint, token, refresh, lock }: {
  endpoint: string; token: string; refresh: number; lock: () => void;
}) {
  const [state, setState] = useState<CounterState>();
  const [now, setNow] = useState(Date.now);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const pending = useRef<string>(null);
  const writeVersion = useRef(0);
  const url = endpoint + "/api/counter";

  useEffect(() => {
    const controller = new AbortController();
    let readVersion = 0;
    async function load() {
      if (active.current) return;
      const reading = ++readVersion;
      const version = writeVersion.current;
      try {
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store", signal: controller.signal,
        });
        const result = await response.json() as CounterReply;
        if (controller.signal.aborted || reading !== readVersion || version !== writeVersion.current) return;
        if (response.status === 401) return lock();
        if (result.counter) {
          setState(result.counter);
          setNow(Date.now());
        }
        if (!pending.current) setError(result.counter ? "" : result.error ?? "Couldn’t load the counter.");
      } catch {
        if (!controller.signal.aborted && reading === readVersion && version === writeVersion.current && !pending.current) {
          setError("Couldn’t load the counter. Try refreshing.");
        }
      }
    }
    const whenVisible = () => { if (document.visibilityState === "visible") void load(); };
    void load();
    const interval = window.setInterval(whenVisible, 30_000);
    document.addEventListener("visibilitychange", whenVisible);
    window.addEventListener("online", whenVisible);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", whenVisible);
      window.removeEventListener("online", whenVisible);
    };
  }, [url, token, refresh, lock]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const count = state?.day === counterDay(new Date(now)) ? state.count : 0;
  const sinceTick = state?.lastTick ? elapsed(state.lastTick, now) : null;

  async function tick() {
    if (active.current || !state) return;
    active.current = true;
    writeVersion.current++;
    setSaving(true);
    setError("");
    const id = pending.current ??= crypto.randomUUID();
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const result = await response.json() as CounterReply;
      if (response.status === 401) return lock();
      if (result.counter) {
        setState(result.counter);
        setNow(Date.now());
      }
      if (response.ok) pending.current = null;
      if (!response.ok) setError(result.error ?? "Couldn’t confirm the tick. Try again.");
    } catch {
      setError("Couldn’t confirm the tick. Try again.");
    } finally {
      active.current = false;
      setSaving(false);
    }
  }

  return <div className="counter">
    <div className="counter-row">
      <Hash size={20} aria-hidden="true" />
      <span>counter</span>
      <div className="counter-info">
        {state ? <>
          <output className="counter-total" aria-label="Daily tick count">{count}/{counterTarget}</output>
          {sinceTick && <>
            <span className="counter-separator" aria-hidden="true"> · </span>
            <time className="counter-elapsed" dateTime={`PT${sinceTick.hours}H${sinceTick.minutes}M`}
              aria-label={`${sinceTick.hours} hours and ${sinceTick.minutes} minutes since last tick`}>
              {sinceTick.hours}h{String(sinceTick.minutes).padStart(2, "0")}m
            </time>
          </>}
        </> : !error && <span className="counter-elapsed" role="status">Loading…</span>}
      </div>
      <button type="button" className="add-item" disabled={!state || saving}
        aria-label={pending.current && !saving ? "Retry tick" : "Record tick"} onClick={() => void tick()}>
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
    {error && <p className="notice" role="status">{error}</p>}
  </div>;
}
