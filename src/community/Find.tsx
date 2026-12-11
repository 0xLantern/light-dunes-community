import { useEffect, useState, type MouseEvent } from "react";
import { Bookmark } from "lucide-react";
import { get, post } from "./api";
import { go } from "./router";

type Saved = { kind: string; id: string; title: string; href: string; at: number };
type Group = { kind: string; label: string; items: { title: string; snippet: string; href: string }[] };

const link = (path: string) => ({ href: path, onClick: (e: MouseEvent) => { e.preventDefault(); go(path); } });
const keyOf = (kind: string, id: string) => `${kind}:${id}`;

// One read of the member's saved list per page load, shared by every SaveButton on the page.
let savedKeys: Promise<Set<string>> | null = null;
const loadKeys = () => (savedKeys ??= get<{ items: Saved[] }>("saved").then((d) => new Set(d.items.map((s) => keyOf(s.kind, s.id))), () => new Set<string>()));

/** Bookmark a resource, event, post, need or project for the Saved page (api/_saved.ts). */
export function SaveButton({ kind, id, title, href }: { kind: "resource" | "event" | "post" | "need" | "project"; id: string; title: string; href: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => { let live = true; void loadKeys().then((s) => live && setOn(s.has(keyOf(kind, id)))); return () => { live = false; }; }, [kind, id]);
  async function toggle() {
    const { saved } = await post<{ saved: boolean }>("save-toggle", { kind, id, title: title.slice(0, 120), href });
    setOn(saved);
    const s = await loadKeys();
    if (saved) s.add(keyOf(kind, id)); else s.delete(keyOf(kind, id));
  }
  return (
    <button type="button" aria-pressed={on} onClick={() => void toggle().catch(() => {})} className="inline-flex items-center gap-1 text-sm text-fg-faint hover:text-fg" title={on ? "Saved" : "Save for later"}>
      <Bookmark size={15} aria-hidden className={on ? "fill-accent text-accent" : ""} /> {on ? "Saved" : "Save"}
    </button>
  );
}

const KIND_LABEL: Record<string, string> = { resource: "Resource", event: "Event", post: "Post", need: "Need", project: "Project" };

/** Everything the member saved, newest first. */
export function SavedPage() {
  const [items, setItems] = useState<Saved[] | null>(null);
  useEffect(() => { get<{ items: Saved[] }>("saved").then((d) => setItems(d.items), () => setItems([])); }, []);
  async function remove(s: Saved) {
    await post("save-toggle", { kind: s.kind, id: s.id });
    setItems((l) => (l ?? []).filter((x) => x !== s));
    savedKeys = null;
  }
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Saved</h1>
      <p className="text-[15px] text-muted">Resources, events, posts, needs and projects you bookmarked.</p>
      {items === null ? <p className="text-sm text-fg-faint" role="status">Loading…</p>
        : items.length === 0 ? <p className="text-[15px] text-muted">Nothing saved yet. Tap Save on anything you want to come back to.</p>
        : (
          <ul className="divide-y divide-line rounded-card border border-line bg-panel">
            {items.map((s) => (
              <li key={keyOf(s.kind, s.id)} className="flex items-center gap-3 p-3">
                <span className="rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-fg-soft">{KIND_LABEL[s.kind] ?? s.kind}</span>
                <a {...link(s.href)} className="min-w-0 flex-1 truncate font-semibold text-fg hover:underline">{s.title}</a>
                <button type="button" onClick={() => void remove(s)} className="text-sm text-fg-faint hover:text-fg">Remove</button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

/** One search box across members, resources, events, projects, needs and posts (api/_search.ts). */
export function SearchPage() {
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setGroups(null); return; }
    // Wait for a pause in typing before asking.
    const t = setTimeout(() => {
      setBusy(true);
      get<{ groups: Group[] }>("search", { q: term }).then((d) => setGroups(d.groups), () => setGroups([])).finally(() => setBusy(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Search</h1>
      <label className="sr-only" htmlFor="search-q">Search the community</label>
      <input id="search-q" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Members, resources, events, projects, needs, posts"
        className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg" />
      {busy && <p className="text-sm text-fg-faint" role="status">Searching…</p>}
      {groups !== null && !busy && groups.length === 0 && <p className="text-[15px] text-muted">Nothing matches "{q.trim()}".</p>}
      {(groups ?? []).map((g) => (
        <section key={g.kind} aria-labelledby={`s-${g.kind}`} className="space-y-2">
          <h2 id={`s-${g.kind}`} className="text-sm font-bold uppercase tracking-[0.16em] text-fg-soft">{g.label}</h2>
          <ul className="space-y-1">
            {g.items.map((i, n) => (
              <li key={`${i.href}-${n}`}>
                <a {...link(i.href)} className="block rounded-lg border border-line bg-panel px-3 py-2 hover:border-accent">
                  <span className="block font-semibold text-fg">{i.title}</span>
                  {i.snippet && <span className="block truncate text-sm text-fg-faint">{i.snippet}</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
