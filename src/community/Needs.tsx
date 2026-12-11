import { useEffect, useState } from "react";
import { get, post } from "./api";
import { SaveButton } from "./Find";

type Need = { id: string; title: string; for: string; detail: string; skills: string[]; at: number; helpers: number; mine: boolean };
type Met = { id: string; title: string; for: string; helped: number };

/** Open needs from churches and ministries. A member offers to help; the owner follows up (api/_needs.ts). */
export default function Needs() {
  const [items, setItems] = useState<Need[] | null>(null);
  const [error, setError] = useState("");
  const [met, setMet] = useState<Met[]>([]);

  useEffect(() => {
    get<{ items: Need[]; met?: Met[] }>("needs").then((d) => { setItems(d.items); setMet(d.met ?? []); }, () => setItems([]));
  }, []);

  async function offer(n: Need) {
    setError("");
    try {
      const { mine } = await post<{ mine: boolean }>("need-offer", { id: n.id });
      setItems((list) => (list ?? []).map((x) => (x.id === n.id ? { ...x, mine, helpers: x.helpers + (mine ? 1 : -1) } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Needs</h1>
      <p className="text-[15px] text-muted">What churches and ministries are asking for. Offer to help and we'll get in touch with the next step.</p>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-muted">No open needs right now. New ones are announced on the home page.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((n) => (
            <li key={n.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <h2 className="font-display text-xl font-semibold text-fg">{n.title}</h2>
              {n.for && <p className="text-sm text-fg-soft">For: {n.for}</p>}
              {n.detail && <p className="whitespace-pre-line text-[15px] text-fg">{n.detail}</p>}
              {n.skills.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Skills needed">
                  {n.skills.map((s) => <li key={s} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-fg-soft">{s}</li>)}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  aria-pressed={n.mine}
                  onClick={() => void offer(n)}
                  className={n.mine ? "rounded-full border border-accent px-4 py-2 text-sm font-semibold text-accent" : "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110"}
                >
                  {n.mine ? "You offered. Withdraw?" : "I can help"}
                </button>
                <SaveButton kind="need" id={n.id} title={n.title} href="/workspace/needs" />
                <span className="text-sm text-fg-faint">{n.helpers === 0 ? "No one has offered yet" : n.helpers === 1 ? "1 person offered" : `${n.helpers} people offered`}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {met.length > 0 && (
        <section aria-labelledby="met-h" className="space-y-2">
          <h2 id="met-h" className="font-display text-xl font-semibold text-fg">Recently met</h2>
          <ul className="space-y-1 text-[15px] text-fg">
            {met.map((n) => <li key={n.id}><strong>{n.title}</strong>{n.for && ` for ${n.for}`}, thanks to {n.helped === 1 ? "1 member" : `${n.helped} members`}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
