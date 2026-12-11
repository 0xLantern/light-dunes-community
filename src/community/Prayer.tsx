import { useEffect, useState } from "react";
import { get, post } from "./api";

type Prayer = { id: string; text: string; by: string | null; at: number; praying: number; mine: boolean; canDelete: boolean; answered: boolean; canAnswer: boolean;
  note: string; reminder?: boolean; encouragements: { id: string; by: string; text: string; at: number; mine: boolean }[];
};
type Filter = "all" | "open" | "answered";

const errorOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Members carry each other's needs (api/_prayer.ts). Signed-in only. */
export default function PrayerWall() {
  const [items, setItems] = useState<Prayer[] | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [anon, setAnon] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");

  const load = () => get<{ items: Prayer[] }>("prayers").then((d) => setItems(d.items), (e) => { setItems([]); setError(errorOf(e)); });
  useEffect(() => { void load(); }, []);

  async function act(fn: () => Promise<unknown>) {
    setError("");
    try { await fn(); } catch (e) { setError(errorOf(e)); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    await act(async () => { await post("prayer-add", { text, anon }); setText(""); setAnon(false); await load(); });
    setBusy(false);
  }
  // Reports go to the owner's queue at /admin (api/_moderation.ts); Cancel sends nothing.
  const flag = (kind: "prayer" | "resource", id: string) => {
    const reason = window.prompt("Report this to the owner? Add a reason if you like.");
    if (reason !== null) void act(async () => { await post("item-report", { kind, id, reason: reason.slice(0, 200) }); window.alert("Thanks. The owner will take a look."); });
  };
  const remind = (p: Prayer) => act(async () => {
    const { reminder } = await post<{ reminder: boolean }>("prayer-remind", { id: p.id });
    setItems((l) => (l ?? []).map((x) => (x.id === p.id ? { ...x, reminder } : x)));
  });
  const praying = (p: Prayer) => act(async () => {
    const { mine } = await post<{ mine: boolean }>("prayer-praying", { id: p.id });
    setItems((l) => (l ?? []).map((x) => (x.id === p.id ? { ...x, mine, praying: x.praying + (mine === x.mine ? 0 : mine ? 1 : -1) } : x)));
  });
  const answer = (p: Prayer) => {
    // Marking answered offers an optional testimony; Cancel keeps it unmarked.
    const note = p.answered ? "" : window.prompt("Want to share what happened? (optional, up to 300 characters)", "");
    if (note === null) return;
    void act(async () => {
      const r = await post<{ answered: boolean; note: string }>("prayer-answered", { id: p.id, note });
      setItems((l) => (l ?? []).map((x) => (x.id === p.id ? { ...x, answered: r.answered, note: r.note } : x)));
    });
  };
  const shown = (items ?? []).filter((p) => filter === "all" || (filter === "answered") === p.answered);
  const remove = (p: Prayer) => {
    if (window.confirm("Delete this request?")) void act(async () => { await post("prayer-delete", { id: p.id }); setItems((l) => (l ?? []).filter((x) => x.id !== p.id)); });
  };

  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Prayer wall</h1>
      <p className="text-[15px] text-muted">Share what's on your heart. Only signed-in members see this page.</p>

      <PartnerCard />

      <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-card border border-line bg-panel p-4">
        <label className="block space-y-1 text-sm font-semibold text-fg">
          <span>Your request</span>
          <textarea required maxLength={500} rows={3} value={text} onChange={(e) => setText(e.target.value)}
            className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-[15px] font-normal text-fg" />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-fg-soft">
            <input type="checkbox" checked={anon} onChange={(e) => setAnon(e.target.checked)} />
            Post as "A member" instead of my name
          </label>
          <button type="submit" disabled={busy} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60">
            {busy ? "Posting…" : "Post request"}
          </button>
        </div>
      </form>

      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div role="group" aria-label="Show" className="flex gap-2 text-sm">
        {(["all", "open", "answered"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
            className={filter === f ? "rounded-full bg-accent px-3 py-1 font-semibold text-on-accent" : "rounded-full border border-line px-3 py-1 font-semibold text-fg-soft hover:text-fg"}>
            {f === "all" ? "All" : f === "open" ? "Open" : "Answered"}
          </button>
        ))}
      </div>
      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-[15px] text-muted">{items.length === 0 ? "No requests yet." : "Nothing here yet."}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((p) => (
            <li key={p.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <p className="text-xs text-fg-faint">
                {p.by ?? "A member"} · {day(p.at)}
                {p.answered && <span className="ml-2 rounded-full bg-accent/10 px-2 py-0.5 font-semibold text-accent">Answered</span>}
              </p>
              <p className="whitespace-pre-line text-[15px] text-fg">{p.text}</p>
              {p.note && <p className="rounded-lg bg-accent/10 px-3 py-2 text-sm text-fg"><span className="font-semibold text-accent">Answered: </span>{p.note}</p>}
              <div className="flex flex-wrap items-center gap-3 pt-1 text-sm">
                <button type="button" aria-pressed={p.mine} onClick={() => void praying(p)}
                  className={p.mine ? "rounded-full border border-accent px-3 py-1.5 font-semibold text-accent" : "rounded-full border border-line px-3 py-1.5 font-semibold text-fg-soft hover:text-fg"}>
                  {p.mine ? "Praying ✓" : "Praying"}
                </button>
                <span className="text-fg-faint">{p.praying === 0 ? "Be the first to pray" : p.praying === 1 ? "1 person praying" : `${p.praying} people praying`}</span>
                {p.canAnswer && (
                  <button type="button" aria-pressed={p.answered} onClick={() => void answer(p)} className="font-semibold text-accent hover:underline">
                    {p.answered ? "Not answered yet" : "Mark answered"}
                  </button>
                )}
                {!p.answered && !p.canAnswer && (
                  <button type="button" aria-pressed={!!p.reminder} onClick={() => void remind(p)} className="text-fg-faint hover:text-fg">
                    {p.reminder ? "Reminder set ✓" : "Remind me tomorrow"}
                  </button>
                )}
                {p.canDelete && <button type="button" onClick={() => remove(p)} className="text-fg-faint hover:text-red-600">Delete</button>}
                {!p.canDelete && <button type="button" onClick={() => flag("prayer", p.id)} className="text-fg-faint hover:text-fg">Report</button>}
              </div>
              <Encouragements p={p} onSent={() => void load()} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Short notes of support under a request, and a box to add one. */
function Encouragements({ p, onSent }: { p: Prayer; onSent: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try { await post("prayer-encourage", { id: p.id, text }); setText(""); setOpen(false); onSent(); } catch (err) { setError(errorOf(err)); }
  }
  return (
    <div className="space-y-2 border-t border-line pt-2">
      {p.encouragements.map((e) => (
        <p key={e.id} className="text-sm text-fg-soft"><span className="font-semibold text-fg">{e.by}:</span> {e.text}</p>
      ))}
      {open ? (
        <form onSubmit={(e) => void send(e)} className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor={`enc-${p.id}`}>Encouragement</label>
          <input id={`enc-${p.id}`} required maxLength={300} value={text} onChange={(e) => setText(e.target.value)} placeholder="A short word of encouragement"
            className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm text-fg" />
          <button type="submit" className="rounded-full bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent hover:brightness-110">Send</button>
          {error && <p className="w-full text-sm text-red-600" role="alert">{error}</p>}
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="text-sm font-semibold text-accent hover:underline">Encourage</button>
      )}
    </div>
  );
}

type Partner = { status: "none" | "waiting" | "paired"; partner?: { name: string; code: string }; until?: number };

/** A month-long prayer partner, matched with the next member who asks (api/_prayer.ts). */
function PartnerCard() {
  const [p, setP] = useState<Partner | null>(null);
  const load = () => get<Partner>("prayer-partner").then(setP, () => {});
  useEffect(() => { void load(); }, []);
  if (!p || !p.status) return null;
  const set = (on: boolean) => post("prayer-partner", { on }).then(load, () => {});
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-panel p-4 text-sm">
      <p className="text-fg">
        {p.status === "paired" && p.partner
          ? <>Your prayer partner is <a href={`/workspace/members/${p.partner.code}`} className="font-semibold underline">{p.partner.name}</a>{p.until ? ` until ${day(p.until)}` : ""}.</>
          : p.status === "waiting" ? "You're waiting to be matched with a prayer partner."
          : "Pray with one other member for a month."}
      </p>
      {p.status === "none"
        ? <button type="button" onClick={() => void set(true)} className="rounded-full border border-accent px-3 py-1.5 font-semibold text-accent">Find a prayer partner</button>
        : <button type="button" onClick={() => { if (p.status === "waiting" || window.confirm("End this prayer partnership?")) void set(false); }} className="text-fg-faint hover:text-fg">{p.status === "paired" ? "End it" : "Stop waiting"}</button>}
    </section>
  );
}
