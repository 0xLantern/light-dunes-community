import { useState, type FormEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Copy, Download, Plus, Trash2 } from "lucide-react";
import { newId, saveLabel, useDesk } from "./useDesk";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const icon = "grid size-8 place-items-center rounded-full text-fg-faint hover:bg-canvas-sunk/60 hover:text-fg";

function Page({ title, status, children }: { title: string; status: string; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold text-fg">{title}</h1>
        <p className="text-xs text-fg-faint" role="status">{status}</p>
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Task board
// ---------------------------------------------------------------------------

type Card = { id: string; title: string; column: Column };
type Column = "todo" | "doing" | "done";
const COLUMNS: { id: Column; label: string }[] = [
  { id: "todo", label: "To do" },
  { id: "doing", label: "Doing" },
  { id: "done", label: "Done" },
];

export function Board() {
  const { data, set, status, message } = useDesk<{ cards: Card[] }>("board", { cards: [] });
  const [title, setTitle] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    set({ cards: [...data.cards, { id: newId(), title: title.trim(), column: "todo" }] });
    setTitle("");
  };
  const move = (id: string, column: Column) => set({ cards: data.cards.map((c) => (c.id === id ? { ...c, column } : c)) });
  const remove = (id: string) => set({ cards: data.cards.filter((c) => c.id !== id) });

  return (
    <Page title="Task board" status={saveLabel(status, message)}>
      <form onSubmit={add} className="flex gap-2">
        <label htmlFor="card" className="sr-only">New task</label>
        <input id="card" maxLength={200} placeholder="Add a task" value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
        <button type="submit" className={button}><Plus size={15} aria-hidden /> Add</button>
      </form>
      <div className="grid gap-4 md:grid-cols-3">
        {COLUMNS.map((col, i) => (
          <section key={col.id} aria-label={col.label} className="rounded-card border border-line bg-panel/70 p-3">
            <h2 className="mb-2 px-1 text-sm font-semibold text-fg">{col.label} <span className="text-fg-faint">{data.cards.filter((c) => c.column === col.id).length}</span></h2>
            <ul className="space-y-2">
              {data.cards.filter((c) => c.column === col.id).map((c) => (
                <li key={c.id} className="rounded-lg border border-line bg-panel p-3 shadow-card">
                  <p className={`text-[15px] ${col.id === "done" ? "text-fg-faint line-through" : "text-fg"}`}>{c.title}</p>
                  <div className="mt-2 flex items-center gap-1">
                    {i > 0 && <button type="button" aria-label={`Move to ${COLUMNS[i - 1].label}`} onClick={() => move(c.id, COLUMNS[i - 1].id)} className={icon}><ChevronLeft size={16} aria-hidden /></button>}
                    {i < COLUMNS.length - 1 && <button type="button" aria-label={`Move to ${COLUMNS[i + 1].label}`} onClick={() => move(c.id, COLUMNS[i + 1].id)} className={icon}><ChevronRight size={16} aria-hidden /></button>}
                    <button type="button" aria-label="Delete task" onClick={() => remove(c.id)} className={`${icon} ml-auto`}><Trash2 size={14} aria-hidden /></button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Sheet
// ---------------------------------------------------------------------------

const ROWS = 30;
const COLS = 8;
const colName = (i: number) => String.fromCharCode(65 + i);

export function Sheet() {
  const { data, set, status, message } = useDesk<{ cells: Record<string, string> }>("sheet", { cells: {} });
  const edit = (key: string, value: string) => {
    const cells = { ...data.cells };
    if (value) cells[key] = value;
    else delete cells[key];
    set({ cells });
  };
  function exportCsv() {
    const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = Array.from({ length: ROWS }, (_, r) => Array.from({ length: COLS }, (_, c) => quote(data.cells[`${colName(c)}${r + 1}`] ?? "")).join(","));
    const url = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "sheet.csv" });
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <Page title="Sheet" status={saveLabel(status, message)}>
      <button type="button" onClick={exportCsv} className={button}><Download size={15} aria-hidden /> Download CSV</button>
      <div className="overflow-auto rounded-card border border-line bg-panel">
        <table className="border-collapse text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 w-10 border border-line bg-canvas-sunk/60" />
              {Array.from({ length: COLS }, (_, c) => <th key={c} scope="col" className="min-w-32 border border-line bg-canvas-sunk/60 px-2 py-1 font-semibold text-fg-soft">{colName(c)}</th>)}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: ROWS }, (_, r) => (
              <tr key={r}>
                <th scope="row" className="sticky left-0 border border-line bg-canvas-sunk/60 px-2 text-fg-faint">{r + 1}</th>
                {Array.from({ length: COLS }, (_, c) => {
                  const key = `${colName(c)}${r + 1}`;
                  return (
                    <td key={key} className="border border-line p-0">
                      <input aria-label={`Cell ${key}`} value={data.cells[key] ?? ""} maxLength={500} onChange={(e) => edit(key, e.target.value)} className="w-full bg-transparent px-2 py-1 text-fg focus:bg-accent/5 focus:outline-none" />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

type Event = { id: string; date: string; title: string };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function CalendarPage() {
  const { data, set, status, message } = useDesk<{ events: Event[] }>("calendar", { events: [] });
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [date, setDate] = useState(() => iso(new Date()));
  const [title, setTitle] = useState("");

  const start = new Date(month);
  start.setDate(1 - ((month.getDay() + 6) % 7)); // weeks start Monday
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const today = iso(new Date());

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !date) return;
    set({ events: [...data.events, { id: newId(), date, title: title.trim() }].sort((a, b) => a.date.localeCompare(b.date)) });
    setTitle("");
  };
  const remove = (id: string) => set({ events: data.events.filter((e) => e.id !== id) });
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  return (
    <Page title="Calendar" status={saveLabel(status, message)}>
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <label htmlFor="ev-date" className="sr-only">Date</label>
        <input id="ev-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={`${field} w-auto`} />
        <label htmlFor="ev-title" className="sr-only">What</label>
        <input id="ev-title" maxLength={120} placeholder="What's happening" value={title} onChange={(e) => setTitle(e.target.value)} className={`${field} min-w-48 flex-1`} />
        <button type="submit" className={button}><Plus size={15} aria-hidden /> Add</button>
      </form>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className={icon}><ChevronLeft size={16} aria-hidden /></button>
        <h2 className="min-w-40 text-center font-semibold text-fg">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <button type="button" aria-label="Next month" onClick={() => shift(1)} className={icon}><ChevronRight size={16} aria-hidden /></button>
      </div>
      <div className="grid grid-cols-7 overflow-hidden rounded-card border border-line bg-panel text-sm">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="border-b border-line px-2 py-1 font-semibold text-fg-faint">{d}</div>)}
        {days.map((d) => {
          const key = iso(d);
          const events = data.events.filter((e) => e.date === key);
          return (
            <div key={key} className={`min-h-20 border-b border-r border-line p-1 ${d.getMonth() !== month.getMonth() ? "bg-canvas-sunk/40 text-fg-faint" : ""}`}>
              <p className={`text-xs ${key === today ? "font-bold text-accent-deep" : ""}`}>{d.getDate()}</p>
              {events.map((e) => (
                <p key={e.id} className="group mt-0.5 flex items-center gap-1 truncate rounded bg-accent/10 px-1 text-xs text-fg">
                  <span className="truncate">{e.title}</span>
                  <button type="button" aria-label={`Delete ${e.title}`} onClick={() => remove(e.id)} className="ml-auto opacity-0 group-hover:opacity-100 focus:opacity-100"><Trash2 size={11} aria-hidden /></button>
                </p>
              ))}
            </div>
          );
        })}
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

type Link = { id: string; title: string; url: string };

export function Links() {
  const { data, set, status, message } = useDesk<{ links: Link[] }>("links", { links: [] });
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    const href = /^https?:\/\//.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    try {
      new URL(href);
    } catch {
      return setError("That doesn't look like a web address.");
    }
    setError("");
    set({ links: [...data.links, { id: newId(), title: title.trim() || href, url: href }] });
    setTitle("");
    setUrl("");
  };
  return (
    <Page title="Links" status={saveLabel(status, message)}>
      <form onSubmit={add} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <label htmlFor="ln-title" className="sr-only">Name</label>
        <input id="ln-title" maxLength={120} placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
        <label htmlFor="ln-url" className="sr-only">Address</label>
        <input id="ln-url" required maxLength={500} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} className={field} />
        <button type="submit" className={button}><Plus size={15} aria-hidden /> Add</button>
      </form>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {data.links.length === 0 ? (
        <p className="text-[15px] text-muted">Save the client portals, tools and docs you open every day.</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-panel">
          {data.links.map((l) => (
            <li key={l.id} className="flex items-center gap-3 px-4 py-2">
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-semibold text-fg hover:text-accent-deep">{l.title}</a>
              <span className="hidden min-w-0 max-w-[40%] truncate text-xs text-fg-faint sm:block">{l.url}</span>
              <button type="button" aria-label={`Delete ${l.title}`} onClick={() => set({ links: data.links.filter((x) => x.id !== l.id) })} className={icon}><Trash2 size={14} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Snippets
// ---------------------------------------------------------------------------

type Snippet = { id: string; title: string; body: string };

export function Snippets() {
  const { data, set, status, message } = useDesk<{ snippets: Snippet[] }>("snippets", { snippets: [] });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [copied, setCopied] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    set({ snippets: [{ id: newId(), title: title.trim() || body.trim().slice(0, 40), body }, ...data.snippets] });
    setTitle("");
    setBody("");
  };
  return (
    <Page title="Snippets" status={saveLabel(status, message)}>
      <form onSubmit={add} className="space-y-2 rounded-card border border-line bg-panel p-4">
        <label htmlFor="sn-title" className="sr-only">Name</label>
        <input id="sn-title" maxLength={80} placeholder="Name, e.g. Follow-up after a call" value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
        <label htmlFor="sn-body" className="sr-only">Text</label>
        <textarea id="sn-body" rows={4} maxLength={5000} placeholder="The text you keep typing" value={body} onChange={(e) => setBody(e.target.value)} className={field} />
        <button type="submit" className={button}><Plus size={15} aria-hidden /> Save snippet</button>
      </form>
      <ul className="space-y-3">
        {data.snippets.map((s) => (
          <li key={s.id} className="rounded-card border border-line bg-panel p-4">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate font-semibold text-fg">{s.title}</p>
              <button type="button" onClick={() => navigator.clipboard?.writeText(s.body).then(() => setCopied(s.id), () => {})} className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-xs font-semibold text-fg-soft hover:text-fg">
                <Copy size={12} aria-hidden /> {copied === s.id ? "Copied" : "Copy"}
              </button>
              <button type="button" aria-label={`Delete ${s.title}`} onClick={() => set({ snippets: data.snippets.filter((x) => x.id !== s.id) })} className={icon}><Trash2 size={14} aria-hidden /></button>
            </div>
            <p className="mt-2 line-clamp-4 whitespace-pre-line text-sm text-fg-soft">{s.body}</p>
          </li>
        ))}
      </ul>
    </Page>
  );
}
