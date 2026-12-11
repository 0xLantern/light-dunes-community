import { useEffect, useRef, useState, type FormEvent } from "react";
import { ImagePlus, Pencil, Trash2 } from "lucide-react";
import { get, post } from "./api";
import { fitToWebp } from "./imageResize";
import Avatar from "./Avatar";

type Reaction = { emoji: string; count: number; mine: boolean };
type Message = {
  id: string; at: number; name: string; code: string; avatar: number; text: string;
  image: boolean; edited: boolean; deleted: boolean; mine: boolean; reactions: Reaction[];
};

// Same list as EMOJI in api/_chat.ts.
const EMOJI = ["👍", "❤️", "😂", "🎉", "🙏", "👀"];
const POLL_MS = 5000;
const quiet = "rounded-full px-1.5 py-0.5 text-xs text-fg-faint hover:bg-canvas-sunk/60 hover:text-fg";

/** Highlight @Names, so a mention stands out in the room. */
function withMentions(text: string) {
  return text.split(/(@[\p{L}][\p{L}'-]{1,30})/u).map((part, i) =>
    part.startsWith("@") ? <span key={i} className="font-semibold text-accent-deep">{part}</span> : part,
  );
}

/** The members' chat room, refreshed every few seconds while the tab is open. */
export default function Chat() {
  const [items, setItems] = useState<Message[] | null>(null);
  const [text, setText] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const bottom = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  // Load the room, then poll while the page is visible.
  useEffect(() => {
    let alive = true;
    get<{ items: Message[] }>("chat").then((d) => alive && setItems(d.items), (err: Error) => alive && setError(err.message));
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  // shortcut: each poll reloads the last 50 messages; switch to ?after= deltas if the room gets busy.
  useEffect(() => {
    if (tick === 0) return;
    get<{ items: Message[] }>("chat").then((d) => setItems(d.items), () => {});
  }, [tick]);

  useEffect(() => {
    if (atBottom.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [items]);

  async function send(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      if (editing) await post("chat-edit", { id: editing, text });
      else await post("chat", { text, image });
      setText("");
      setImage(null);
      setEditing(null);
      atBottom.current = true;
      setTick((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't send.");
    }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    try {
      setImage(await fitToWebp(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "That image didn't load.");
    }
  }

  async function act(action: "chat-react" | "chat-delete", body: Record<string, string>) {
    if (action === "chat-delete" && !window.confirm("Delete this message?")) return;
    await post(action, body).catch((err: Error) => setError(err.message));
    setTick((n) => n + 1);
  }

  return (
    <div className="flex h-[calc(100dvh-9rem)] flex-col">
      <h1 className="font-display text-3xl font-semibold text-fg">Chat</h1>
      <div
        className="mt-3 flex-1 space-y-3 overflow-auto rounded-card border border-line bg-panel p-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        aria-live="polite"
      >
        {items === null && <p className="text-sm text-fg-faint" role="status">Loading…</p>}
        {items?.length === 0 && <p className="text-[15px] text-muted">No messages yet. Say hello.</p>}
        {items?.map((m) => (
          <div key={m.id} className="group flex gap-3">
            <Avatar code={m.code} version={m.avatar} name={m.name} size={32} />
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-semibold text-fg">{m.name}</span>{" "}
                <span className="text-xs text-fg-faint">{new Date(m.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}{m.edited ? " · edited" : ""}</span>
              </p>
              {m.deleted ? (
                <p className="text-sm italic text-fg-faint">Message removed</p>
              ) : (
                <>
                  {m.text && <p className="whitespace-pre-line break-words text-[15px] text-fg-soft">{withMentions(m.text)}</p>}
                  {m.image && <img src={`/api/community?action=chat-image&id=${m.id}`} alt="" loading="lazy" className="mt-1 max-h-72 rounded-lg border border-line" />}
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {m.reactions.map((r) => (
                      <button key={r.emoji} type="button" aria-pressed={r.mine} onClick={() => void act("chat-react", { id: m.id, emoji: r.emoji })} className={`rounded-full border px-2 py-0.5 text-xs ${r.mine ? "border-accent bg-accent/10" : "border-line"}`}>
                        {r.emoji} {r.count}
                      </button>
                    ))}
                    <span className="flex gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                      {EMOJI.map((emoji) => (
                        <button key={emoji} type="button" aria-label={`React ${emoji}`} onClick={() => void act("chat-react", { id: m.id, emoji })} className={quiet}>{emoji}</button>
                      ))}
                      {m.mine && (
                        <>
                          <button type="button" aria-label="Edit message" onClick={() => { setEditing(m.id); setText(m.text); }} className={quiet}><Pencil size={12} aria-hidden /></button>
                          <button type="button" aria-label="Delete message" onClick={() => void act("chat-delete", { id: m.id })} className={quiet}><Trash2 size={12} aria-hidden /></button>
                        </>
                      )}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      <form onSubmit={send} className="mt-3 space-y-2">
        {editing && <p className="text-xs text-fg-faint">Editing your message. <button type="button" className="underline" onClick={() => { setEditing(null); setText(""); }}>Cancel</button></p>}
        {image && (
          <div className="flex items-center gap-2">
            <img src={image} alt="Image to send" className="h-16 rounded-lg border border-line" />
            <button type="button" className="text-xs underline" onClick={() => setImage(null)}>Remove</button>
          </div>
        )}
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <div className="flex items-end gap-2">
          {!editing && (
            <label className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-line bg-panel text-fg-soft hover:text-fg" aria-label="Attach an image">
              <ImagePlus size={17} aria-hidden />
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
          )}
          <label htmlFor="chat-input" className="sr-only">Message</label>
          <textarea
            id="chat-input"
            rows={1}
            maxLength={2000}
            placeholder="Message the community (use @Name to mention someone)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            className="min-h-10 w-full resize-none rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none"
          />
          <button type="submit" disabled={!text.trim() && !image} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60">
            {editing ? "Save" : "Send"}
          </button>
        </div>
      </form>
    </div>
  );
}
