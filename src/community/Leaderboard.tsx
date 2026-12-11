import { useEffect, useState } from "react";
import { get } from "./api";
import Avatar, { ProBadge } from "./Avatar";

type Row = { rank: number; points: number; name: string; code: string; avatar: number; headline: string; pro?: boolean };

/** Top 20 members by points: 5 a post, 2 a comment, 1 for each like received. */
export default function Leaderboard() {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    get<{ items: Row[] }>("leaderboard").then((d) => setRows(d.items), () => setRows([]));
  }, []);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Leaderboard</h1>
      <p className="text-[15px] text-muted">Points: 5 for a post, 2 for a comment, 1 for every like your posts get.</p>
      {rows === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-[15px] text-muted">No points yet. Post in the feed to get on the board.</p>
      ) : (
        <ol className="divide-y divide-line rounded-card border border-line bg-panel">
          {rows.map((r) => (
            <li key={r.code || r.rank} className="flex items-center gap-3 px-4 py-3">
              <span className="w-6 text-right font-technical text-sm text-fg-faint">{r.rank}</span>
              <Avatar code={r.code} version={r.avatar} name={r.name} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-fg">{r.name}{r.pro && <ProBadge />}</span>
                {r.headline && <span className="block truncate text-xs text-fg-faint">{r.headline}</span>}
              </span>
              <span className="font-semibold text-accent-deep">{r.points}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
