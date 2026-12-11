import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { get, post } from "./api";
import Avatar from "./Avatar";
import { go } from "./router";

type Thread = { name: string; code: string; avatar: number; lastAt: number; unread: boolean; blocked: boolean };
type Message = { id: string; mine: boolean; text: string; at: number };
type Convo = { with: { name: string; code: string; avatar: number; mentor?: boolean }; blocked: boolean; items: Message[] };

const errorOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
const link = (path: string) => ({ href: path, onClick: (e: MouseEvent) => { e.preventDefault(); go(path); } });
const when = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The member's conversations, newest first (api/_people.ts). Start one from a member's page. */
export default function Messages() {
  const [items, setItems] = useState<Thread[] | null>(null);
  useEffect(() => { get<{ items: Thread[] }>("dm-threads").then((d) => setItems(d.items), () => setItems([])); }, []);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Messages</h1>
      <p className="text-[15px] text-muted">Private conversations with other members. To start one, open someone's page from <a {...link("/workspace/members")} className="underline">Members</a>.</p>
      {items === null ? <p className="text-sm text-fg-faint" role="status">Loading…</p>
        : items.length === 0 ? <p className="text-[15px] text-muted">No conversations yet.</p>
        : (
          <ul className="divide-y divide-line rounded-card border border-line bg-panel">
            {items.map((t) => (
              <li key={t.code}>
                <a {...link(`/workspace/messages/${t.code}`)} className="flex items-center gap-3 p-3 hover:bg-canvas">
                  <Avatar code={t.code} version={t.avatar} name={t.name} size={36} />
                  <span className={`min-w-0 flex-1 truncate ${t.unread ? "font-semibold text-fg" : "text-fg-soft"}`}>{t.name}{t.blocked && <span className="ml-2 text-xs text-fg-faint">(blocked)</span>}</span>
                  {t.unread && <span className="size-2 rounded-full bg-accent" aria-label="Unread" />}
                  <span className="text-xs text-fg-faint">{when(t.lastAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

/** One conversation: messages, a reply box, and block / report. */
export function Conversation({ code }: { code: string }) {
  const [c, setC] = useState<Convo | null | "gone">(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => get<Convo>("dm", { code }).then(setC, () => setC("gone")), [code]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [c]);

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try { await fn(); await load(); } catch (e) { setError(errorOf(e)); }
  }
  const back = <a {...link("/workspace/messages")} className="text-sm text-fg-faint hover:text-fg">← Messages</a>;
  if (c === "gone") return <div className="space-y-3">{back}<p className="text-[15px] text-muted">That member isn't here.</p></div>;
  if (c === null) return <div className="space-y-3">{back}<p className="text-sm text-fg-faint" role="status">Loading…</p></div>;

  return (
    <div className="space-y-4">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a {...link(`/workspace/members/${c.with.code}`)} className="flex items-center gap-3">
          <Avatar code={c.with.code} version={c.with.avatar} name={c.with.name} size={40} />
          <h1 className="font-display text-2xl font-semibold text-fg">{c.with.name}</h1>
        </a>
        <div className="flex gap-3 text-sm">
          <button type="button" className="text-fg-faint hover:text-fg" onClick={() => void run(() => post("dm-block", { code, on: !c.blocked }))}>{c.blocked ? "Unblock" : "Block"}</button>
          <button type="button" className="text-fg-faint hover:text-red-600" onClick={() => {
            const reason = window.prompt("Report this conversation to the owner? They'll see the last few messages. This also blocks them.");
            if (reason !== null) void run(() => post("dm-report", { code, reason }));
          }}>Report</button>
        </div>
      </div>
      <div className="max-h-[60vh] space-y-2 overflow-y-auto rounded-card border border-line bg-panel p-4" aria-live="polite">
        {c.items.length === 0 && <p className="text-sm text-fg-faint">No messages yet. Say hello.</p>}
        {c.items.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
            <p className={`max-w-[80%] whitespace-pre-line rounded-2xl px-3 py-2 text-[15px] ${m.mine ? "bg-accent text-on-accent" : "bg-canvas text-fg"}`}>
              {m.text}<span className={`block text-[11px] ${m.mine ? "text-on-accent/80" : "text-fg-faint"}`}>{when(m.at)}</span>
            </p>
          </div>
        ))}
        <div ref={end} />
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {c.blocked ? <p className="text-sm text-fg-soft">You blocked {c.with.name}. Unblock them to send a message.</p> : (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const t = text; void run(async () => { await post("dm-send", { code, text: t }); setText(""); }); }}>
          <label className="sr-only" htmlFor="dm-text">Message</label>
          <textarea id="dm-text" required maxLength={1000} rows={2} value={text} onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg" />
          <button type="submit" className="self-end rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110">Send</button>
        </form>
      )}
    </div>
  );
}
