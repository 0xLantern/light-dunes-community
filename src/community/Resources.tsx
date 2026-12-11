import { useEffect, useMemo, useState } from "react";
import { get, post } from "./api";
import { SaveButton } from "./Find";

const KINDS = ["guide", "template", "tool", "video", "course", "other"] as const;
type Kind = (typeof KINDS)[number];
const LABEL: Record<Kind, string> = { guide: "Guide", template: "Template", tool: "Tool", video: "Video", course: "Course", other: "Other" };

type Resource = {
  id: string; title: string; url: string; kind: Kind; note: string; by: string; at: number;
  pinned?: boolean; useful: number; mine: boolean; canDelete: boolean;
  collection: string; broken: number; reportedByMe: boolean;
};

const field = "w-full rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg";
const errorOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** A shared library members add to (api/_resources.ts). */
export default function Resources() {
  const [items, setItems] = useState<Resource[] | null>(null);
  const [canPin, setCanPin] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [q, setQ] = useState("");
  const [collection, setCollection] = useState("");
  const [adding, setAdding] = useState(false);

  const load = () =>
    get<{ items: Resource[]; canPin: boolean }>("resources").then(
      (d) => { setItems(d.items); setCanPin(d.canPin); },
      (e) => { setItems([]); setError(errorOf(e)); },
    );
  useEffect(() => { void load(); }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter((r) => (kind === "all" || r.kind === kind) && (!collection || r.collection === collection)
      && (!needle || `${r.title} ${r.note}`.toLowerCase().includes(needle)));
  }, [items, kind, q, collection]);
  const collections = [...new Set((items ?? []).map((r) => r.collection).filter(Boolean))].sort();

  async function act(fn: () => Promise<unknown>) {
    setError("");
    try { await fn(); } catch (e) { setError(errorOf(e)); }
  }
  const useful = (r: Resource) => act(async () => {
    const { mine } = await post<{ mine: boolean }>("resource-useful", { id: r.id });
    setItems((l) => (l ?? []).map((x) => (x.id === r.id ? { ...x, mine, useful: x.useful + (mine === x.mine ? 0 : mine ? 1 : -1) } : x)));
  });
  const remove = (r: Resource) => {
    if (!window.confirm(`Delete "${r.title}"?`)) return;
    void act(async () => {
      await post("resource-delete", { id: r.id });
      setItems((l) => (l ?? []).filter((x) => x.id !== r.id));
    });
  };
  const pin = (r: Resource) => act(async () => { await post("resource-pin", { id: r.id }); await load(); });
  const report = (r: Resource) => {
    if (window.confirm("Report this link as broken? The owner will check it.")) void act(async () => { await post("resource-report", { id: r.id }); await load(); });
  };
  // Reports go to the owner's queue at /admin (api/_moderation.ts); Cancel sends nothing.
  const flag = (kind: "prayer" | "resource", id: string) => {
    const reason = window.prompt("Report this to the owner? Add a reason if you like.");
    if (reason !== null) void act(async () => { await post("item-report", { kind, id, reason: reason.slice(0, 200) }); window.alert("Thanks. The owner will take a look."); });
  };
  const clearReports = (r: Resource) => act(async () => { await post("resource-report-clear", { id: r.id }); await load(); });
  const file = (r: Resource) => {
    const name = window.prompt("Collection name (leave empty to remove)", r.collection);
    if (name !== null) void act(async () => { await post("resource-collection", { id: r.id, name }); await load(); });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-fg">Resources</h1>
          <p className="text-[15px] text-muted">Guides, templates, tools and videos members found useful. Add one you'd send a friend.</p>
        </div>
        <button type="button" onClick={() => setAdding((v) => !v)} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110" aria-expanded={adding}>
          {adding ? "Close" : "Add a resource"}
        </button>
      </div>

      {adding && <AddForm onAdded={() => { setAdding(false); void load(); }} />}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="res-q">Search resources</label>
        <input id="res-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className={`${field} max-w-xs`} />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by type">
          {(["all", ...KINDS] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
              className={kind === k ? "rounded-full bg-accent px-3 py-1 text-xs font-semibold text-on-accent" : "rounded-full border border-line px-3 py-1 text-xs font-semibold text-fg-soft hover:text-fg"}>
              {k === "all" ? "All" : LABEL[k]}
            </button>
          ))}
        </div>
      </div>
      {collections.length > 0 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Collections">
          {["", ...collections].map((c) => (
            <button key={c || "any"} type="button" aria-pressed={collection === c} onClick={() => setCollection(c)}
              className={collection === c ? "rounded-full bg-accent px-3 py-1 text-xs font-semibold text-on-accent" : "rounded-full border border-line px-3 py-1 text-xs font-semibold text-fg-soft hover:text-fg"}>
              {c || "All collections"}
            </button>
          ))}
        </div>
      )}

      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-[15px] text-muted">{items.length === 0 ? "Nothing here yet. Be the first to add a resource." : "Nothing matches that search."}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((r) => (
            <li key={r.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-fg-soft">
                <span className="rounded-full border border-line px-2.5 py-0.5">{LABEL[r.kind]}</span>
                {r.pinned && <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-accent">Pinned</span>}
                {r.collection && <span className="rounded-full border border-accent/40 px-2.5 py-0.5 text-accent">{r.collection}</span>}
                {r.broken > 0 && <span className="rounded-full bg-red-600/10 px-2.5 py-0.5 text-red-600">Reported broken by {r.broken}</span>}
                <span className="font-normal text-fg-faint">Added by {r.by}</span>
              </div>
              <h2 className="font-display text-xl font-semibold text-fg">
                <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="hover:underline">{r.title}</a>
              </h2>
              {r.note && <p className="whitespace-pre-line text-[15px] text-fg">{r.note}</p>}
              <div className="flex flex-wrap items-center gap-3 pt-1 text-sm">
                <button type="button" aria-pressed={r.mine} onClick={() => void useful(r)}
                  className={r.mine ? "rounded-full border border-accent px-3 py-1.5 font-semibold text-accent" : "rounded-full border border-line px-3 py-1.5 font-semibold text-fg-soft hover:text-fg"}>
                  {r.mine ? "Useful ✓" : "Useful"} · {r.useful}
                </button>
                {canPin && <button type="button" onClick={() => void pin(r)} className="text-fg-faint hover:text-fg">{r.pinned ? "Unpin" : "Pin"}</button>}
                {canPin && <button type="button" onClick={() => file(r)} className="text-fg-faint hover:text-fg">Collection</button>}
                {canPin && r.broken > 0 && <button type="button" onClick={() => void clearReports(r)} className="text-fg-faint hover:text-fg">Clear reports</button>}
                {r.reportedByMe ? <span className="text-fg-faint">Reported</span>
                  : <button type="button" onClick={() => report(r)} className="text-fg-faint hover:text-fg">Broken link?</button>}
                <SaveButton kind="resource" id={r.id} title={r.title} href="/workspace/resources" />
                {r.canDelete && <button type="button" onClick={() => remove(r)} className="text-fg-faint hover:text-red-600">Delete</button>}
                {!r.canDelete && <button type="button" onClick={() => flag("resource", r.id)} className="text-fg-faint hover:text-fg">Report</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AddForm({ onAdded }: { onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<Kind>("guide");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("resource-add", { title, url, kind, note });
      onAdded();
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-card border border-line bg-panel p-4">
      <label className="block space-y-1 text-sm font-semibold text-fg">
        <span>Title</span>
        <input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
      </label>
      <label className="block space-y-1 text-sm font-semibold text-fg">
        <span>Link</span>
        <input required type="url" maxLength={500} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} className={field} />
      </label>
      <label className="block space-y-1 text-sm font-semibold text-fg">
        <span>Type</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={field}>
          {KINDS.map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-sm font-semibold text-fg">
        <span>Why it's useful (optional)</span>
        <textarea maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60">
        {busy ? "Adding…" : "Add resource"}
      </button>
    </form>
  );
}
