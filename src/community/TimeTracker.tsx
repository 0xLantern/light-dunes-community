import { useEffect, useState, type FormEvent } from "react";
import { Play, Plus, Square, Trash2 } from "lucide-react";
import { newId, saveLabel, useDesk } from "./useDesk";
import { formatDuration, startOfWeek, todayTotal, weekTotal, type TimeLog } from "./time-model";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Start/stop timer, manual entries, and today's and this week's totals. */
export default function TimeTracker() {
  const { data, set, status, message } = useDesk<TimeLog>("time", { running: null, entries: [] });
  const [task, setTask] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [manual, setManual] = useState(() => ({ task: "", date: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), from: "09:00", to: "10:00" }));
  const [error, setError] = useState("");

  // Tick once a second while a timer runs.
  useEffect(() => {
    if (!data.running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [data.running]);

  function start(e: FormEvent) {
    e.preventDefault();
    set({ ...data, running: { task: task.trim() || "Untitled", start: Date.now() } });
    setTask("");
  }

  function stop() {
    if (!data.running) return;
    set({ running: null, entries: [{ id: newId(), task: data.running.task, start: data.running.start, end: Date.now() }, ...data.entries] });
  }

  function addManual(e: FormEvent) {
    e.preventDefault();
    const s = new Date(`${manual.date}T${manual.from}`).getTime();
    const end = new Date(`${manual.date}T${manual.to}`).getTime();
    if (!(end > s)) return setError("The end time must be after the start time.");
    setError("");
    const entries = [{ id: newId(), task: manual.task.trim() || "Untitled", start: s, end }, ...data.entries].sort((a, b) => b.start - a.start);
    set({ ...data, entries });
    setManual((m) => ({ ...m, task: "" }));
  }

  const week = startOfWeek(now);
  const shown = data.entries.filter((e) => e.end >= week);

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold text-fg">Time tracker</h1>
        <p className="text-xs text-fg-faint" role="status">{saveLabel(status, message)}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-card border border-line bg-panel p-4"><p className="text-xs text-fg-faint">Today</p><p className="font-display text-2xl font-semibold text-fg">{formatDuration(todayTotal(data, now))}</p></div>
        <div className="rounded-card border border-line bg-panel p-4"><p className="text-xs text-fg-faint">This week</p><p className="font-display text-2xl font-semibold text-fg">{formatDuration(weekTotal(data, now))}</p></div>
      </div>

      {data.running ? (
        <div className="flex items-center gap-3 rounded-card border border-accent/30 bg-accent/[0.07] p-4">
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-fg">{data.running.task}</p>
            <p className="text-sm text-fg-soft">Since {clock(data.running.start)} · {formatDuration(now - data.running.start)}</p>
          </div>
          <button type="button" onClick={stop} className={button}><Square size={14} aria-hidden /> Stop</button>
        </div>
      ) : (
        <form onSubmit={start} className="flex gap-2">
          <label htmlFor="tt-task" className="sr-only">What are you working on?</label>
          <input id="tt-task" maxLength={120} placeholder="What are you working on?" value={task} onChange={(e) => setTask(e.target.value)} className={field} />
          <button type="submit" className={button}><Play size={14} aria-hidden /> Start</button>
        </form>
      )}

      <details className="rounded-card border border-line bg-panel p-4">
        <summary className="cursor-pointer text-sm font-semibold text-fg">Add time by hand</summary>
        <form onSubmit={addManual} className="mt-3 grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <input aria-label="Task" maxLength={120} placeholder="Task" value={manual.task} onChange={(e) => setManual({ ...manual, task: e.target.value })} className={field} />
          <input aria-label="Date" type="date" required value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} className={field} />
          <input aria-label="From" type="time" required value={manual.from} onChange={(e) => setManual({ ...manual, from: e.target.value })} className={field} />
          <input aria-label="To" type="time" required value={manual.to} onChange={(e) => setManual({ ...manual, to: e.target.value })} className={field} />
          <button type="submit" className={button}><Plus size={14} aria-hidden /> Add</button>
        </form>
        {error && <p className="mt-2 text-sm text-red-600" role="alert">{error}</p>}
      </details>

      <section aria-labelledby="tt-week">
        <h2 id="tt-week" className="mb-2 font-semibold text-fg">This week</h2>
        {shown.length === 0 ? (
          <p className="text-[15px] text-muted">Nothing logged this week yet.</p>
        ) : (
          <ul className="divide-y divide-line rounded-card border border-line bg-panel">
            {shown.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-fg">{e.task}</span>
                <span className="text-fg-faint">{new Date(e.start).toLocaleDateString(undefined, { weekday: "short" })} {clock(e.start)}–{clock(e.end)}</span>
                <span className="w-16 text-right font-semibold text-fg">{formatDuration(e.end - e.start)}</span>
                <button type="button" aria-label={`Delete ${e.task}`} onClick={() => set({ ...data, entries: data.entries.filter((x) => x.id !== e.id) })} className="grid size-8 place-items-center rounded-full text-fg-faint hover:text-fg"><Trash2 size={14} aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
