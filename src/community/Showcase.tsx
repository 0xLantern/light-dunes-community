import { useEffect, useState } from "react";
import { get } from "./api";
import { STATUS } from "./Projects";

type Item = { id: string; name: string; pitch: string; status: "testing" | "live"; links: { label: string; url: string }[] };

/** Public, signed out: projects members built that are live or in testing (the `showcase` read in api/_projects.ts). */
export default function Showcase() {
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => { get<{ items: Item[] }>("showcase").then((d) => setItems(d.items), () => setItems([])); }, []);
  return (
    <main className="mx-auto max-w-prose space-y-6 px-4 py-12">
      <h1 className="font-display text-3xl font-semibold text-fg">Built by Light Dunes</h1>
      <p className="text-[15px] text-muted">Projects our members built together, live or in testing. <a href="/workspace" className="underline">Join the community</a> to help with the next one.</p>
      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-muted">Nothing to show yet. Check back soon.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((p) => (
            <li key={p.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl font-semibold text-fg">{p.name}</h2>
                <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-accent">{STATUS[p.status]}</span>
              </div>
              {p.pitch && <p className="text-[15px] text-fg-soft">{p.pitch}</p>}
              {p.links.length > 0 && (
                <ul className="flex flex-wrap gap-x-4 gap-y-1">
                  {p.links.map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-accent hover:underline">{l.label}</a></li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
