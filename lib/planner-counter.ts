import { calendarDay, calendarKey } from "./planner-format.ts";

export const counterTarget = 5;
export const counterHeader = "timestamp_utc,id";
export const tickId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export type CounterState = { day: string; count: number; lastTick: string | null };

export function counterDay(now = new Date()): string {
  return calendarKey(calendarDay(0, now));
}

export function readCounter(csv: string, now: Date, id?: string) {
  const [header, ...rows] = csv.trimEnd().split(/\r?\n/);
  if (header !== counterHeader) throw new Error("Invalid counter header");
  const state: CounterState = { day: counterDay(now), count: 0, lastTick: null };
  let recorded = false;
  for (const row of rows) {
    const [stamp, rowId, extra] = row.split(",");
    const time = new Date(stamp);
    if (extra !== undefined || !tickId.test(rowId) || !Number.isFinite(+time) || time.toISOString() !== stamp) {
      throw new Error("Invalid counter row");
    }
    if (counterDay(time) === state.day) state.count++;
    if (state.lastTick === null || stamp > state.lastTick) state.lastTick = stamp;
    if (id === rowId) recorded = true;
  }
  return { state, recorded };
}

export function appendTick(csv: string, id: string, now: Date): string {
  return `${csv.trimEnd()}\n${now.toISOString()},${id}\n`;
}
