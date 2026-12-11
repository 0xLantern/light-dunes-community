// The member's time tracker, stored as the "time" desk document (api/_desk.ts).
export type TimeEntry = { id: string; task: string; start: number; end: number };
export type TimeLog = { running: { task: string; start: number } | null; entries: TimeEntry[] };

const DAY = 24 * 60 * 60 * 1000;

/** Local midnight at the start of `at`'s day. */
export function startOfDay(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Local midnight on the Monday of `at`'s week. */
export function startOfWeek(at: number): number {
  const day = startOfDay(at);
  const weekday = (new Date(day).getDay() + 6) % 7; // Monday = 0
  return new Date(day).setDate(new Date(day).getDate() - weekday);
}

/** Time logged between `from` and `to`, counting the running timer and only the part of each entry inside the window. */
export function totalBetween(log: TimeLog, from: number, to: number, now: number): number {
  const spans = log.entries.map((e) => [e.start, e.end]);
  if (log.running) spans.push([log.running.start, now]);
  return spans.reduce((sum, [s, e]) => sum + Math.max(0, Math.min(e, to) - Math.max(s, from)), 0);
}

export function todayTotal(log: TimeLog, now: number): number {
  return totalBetween(log, startOfDay(now), startOfDay(now) + DAY, now);
}

export function weekTotal(log: TimeLog, now: number): number {
  return totalBetween(log, startOfWeek(now), startOfWeek(now) + 7 * DAY, now);
}

/** "2h 05m", or "0m" for nothing. */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}
