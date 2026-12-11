import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Flag, Heart, MessageCircle, Pin, Trash2 } from "lucide-react";
import { get, post } from "./api";
import { go } from "./router";
import Avatar, { ProBadge } from "./Avatar";
import { SaveButton } from "./Find";

type Byline = { name: string; code: string; avatar: number; headline: string; pro?: boolean };
type Poll = { options: { text: string; votes: number }[]; mine: number | null };
export type FeedPost = Byline & { id: string; text: string; at: number; likes: number; liked: boolean; comments: number; pinned: boolean; mine: boolean; poll?: Poll };
type FeedComment = Byline & { id: string; text: string; at: number; mine: boolean };

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const quiet = "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-sm text-fg-soft hover:bg-canvas-sunk/60 hover:text-fg";

function when(at: number) {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

async function report(kind: "post" | "comment", id: string) {
  const reason = window.prompt("What's wrong with it? (optional)") ?? null;
  if (reason === null) return;
  await post("report", { kind, id, reason }).catch(() => {});
  window.alert("Thanks. I'll take a look.");
}

function Composer({ onPosted }: { onPosted: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // null: no poll; otherwise the option fields (2 to 4).
  const [poll, setPoll] = useState<string[] | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("post", { text, ...(poll ? { poll: poll.map((o) => o.trim()).filter(Boolean) } : {}) });
      setText("");
      setPoll(null);
      onPosted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't post.");
    }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="space-y-2 rounded-card border border-line bg-panel p-4 shadow-card">
      <label htmlFor="compose" className="sr-only">Write a post</label>
      <textarea id="compose" rows={3} maxLength={3000} placeholder="Share a win, ask a question, or post a tip" value={text} onChange={(e) => setText(e.target.value)} className={field} />
      {poll && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-fg">Poll options</legend>
          {poll.map((o, i) => (
            <input key={i} aria-label={`Option ${i + 1}`} maxLength={80} value={o} placeholder={`Option ${i + 1}`} className={field}
              onChange={(e) => setPoll(poll.map((x, j) => (j === i ? e.target.value : x)))} />
          ))}
          {poll.length < 4 && <button type="button" className="text-sm font-semibold text-accent" onClick={() => setPoll([...poll, ""])}>Add an option</button>}
        </fieldset>
      )}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" className={button} disabled={busy || text.trim().length < 2}>{busy ? "Posting…" : "Post"}</button>
        <button type="button" className="text-sm text-fg-faint hover:text-fg" onClick={() => setPoll(poll ? null : ["", ""])}>{poll ? "Remove poll" : "Add a poll"}</button>
      </div>
    </form>
  );
}

function PostCard({ p, onChange, linkToThread = true }: { p: FeedPost; onChange: (p: FeedPost | null) => void; linkToThread?: boolean }) {
  async function like() {
    const { liked } = await post<{ liked: boolean }>("like", { id: p.id });
    onChange({ ...p, liked, likes: p.likes + (liked ? 1 : -1) });
  }
  async function remove() {
    if (!window.confirm("Delete this post?")) return;
    await post("post-delete", { id: p.id });
    onChange(null);
  }
  return (
    <article className="rounded-card border border-line bg-panel p-5 shadow-card">
      <header className="flex items-center gap-3">
        <Avatar code={p.code} version={p.avatar} name={p.name} />
        <div className="min-w-0">
          <p className="font-semibold text-fg">{p.name}{p.pro && <ProBadge />}</p>
          <p className="truncate text-xs text-fg-faint">{p.headline ? `${p.headline} · ` : ""}{when(p.at)}</p>
        </div>
        {p.pinned && <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-accent-deep"><Pin size={13} aria-hidden /> Pinned</span>}
      </header>
      <p className="mt-3 whitespace-pre-line text-[15px] text-fg-soft">{p.text}</p>
      {p.poll && <PollView p={p} onChange={onChange} />}
      <footer className="mt-3 flex flex-wrap items-center gap-1">
        <button type="button" onClick={like} aria-pressed={p.liked} className={quiet}>
          <Heart size={15} aria-hidden className={p.liked ? "fill-accent text-accent" : ""} /> {p.likes}
        </button>
        {linkToThread ? (
          <a href={`/workspace/feed/${p.id}`} onClick={(e) => { e.preventDefault(); go(`/workspace/feed/${p.id}`); }} className={quiet}>
            <MessageCircle size={15} aria-hidden /> {p.comments} {p.comments === 1 ? "comment" : "comments"}
          </a>
        ) : (
          <span className={quiet}><MessageCircle size={15} aria-hidden /> {p.comments}</span>
        )}
        <SaveButton kind="post" id={p.id} title={p.text} href={`/workspace/feed/${p.id}`} />
        {p.mine ? (
          <button type="button" onClick={remove} className={`${quiet} ml-auto`}><Trash2 size={15} aria-hidden /> Delete</button>
        ) : (
          <button type="button" onClick={() => void report("post", p.id)} className={`${quiet} ml-auto`}><Flag size={15} aria-hidden /> Report</button>
        )}
      </footer>
    </article>
  );
}

/** A post's poll: tap an option to vote, tap it again to take the vote back. Counts only. */
function PollView({ p, onChange }: { p: FeedPost; onChange: (p: FeedPost | null) => void }) {
  const poll = p.poll!;
  const total = poll.options.reduce((n, o) => n + o.votes, 0);
  async function vote(i: number) {
    const { mine } = await post<{ mine: number | null }>("vote", { id: p.id, option: i });
    const options = poll.options.map((o, j) => ({ ...o, votes: o.votes - (poll.mine === j ? 1 : 0) + (mine === j ? 1 : 0) }));
    onChange({ ...p, poll: { options, mine } });
  }
  return (
    <ul className="mt-3 space-y-1.5" aria-label="Poll">
      {poll.options.map((o, i) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        return (
          <li key={i}>
            <button type="button" aria-pressed={poll.mine === i} onClick={() => void vote(i).catch(() => {})}
              className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm ${poll.mine === i ? "border-accent" : "border-line"}`}>
              <span className="absolute inset-y-0 left-0 bg-accent/15" style={{ width: `${pct}%` }} aria-hidden />
              <span className="relative flex justify-between gap-3 text-fg"><span>{o.text}{poll.mine === i && " ✓"}</span><span className="text-fg-faint">{o.votes} · {pct}%</span></span>
            </button>
          </li>
        );
      })}
      <li className="text-xs text-fg-faint">{total === 1 ? "1 vote" : `${total} votes`}</li>
    </ul>
  );
}

/** The members' feed, newest first, pinned posts on top. */
export default function Feed() {
  const [items, setItems] = useState<FeedPost[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    get<{ items: FeedPost[]; next: number | null }>("feed").then(
      (d) => {
        setItems(d.items);
        setNext(d.next);
      },
      (err: Error) => setError(err.message),
    );
  }, [version]);

  async function more() {
    if (next === null) return;
    const d = await get<{ items: FeedPost[]; next: number | null }>("feed", { offset: String(next) });
    setItems((list) => [...(list ?? []), ...d.items.filter((p) => !p.pinned)]);
    setNext(d.next);
  }

  const update = (id: string) => (p: FeedPost | null) => setItems((list) => (list ?? []).flatMap((x) => (x.id !== id ? [x] : p ? [p] : [])));

  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Feed</h1>
      <Composer onPosted={() => setVersion((v) => v + 1)} />
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-muted">No posts yet. Start the conversation.</p>
      ) : (
        items.map((p) => <PostCard key={p.id} p={p} onChange={update(p.id)} />)
      )}
      {next !== null && <button type="button" onClick={() => void more()} className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-fg-soft">Load more</button>}
    </div>
  );
}

/** One post and its comments, at /workspace/feed/<id>. */
export function Thread({ id }: { id: string }) {
  const [data, setData] = useState<{ post: FeedPost; comments: FeedComment[] } | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    get<{ post: FeedPost; comments: FeedComment[] }>("post", { id }).then(setData, (err: Error) => setError(err.message));
  }, [id, version]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await post("comment", { post: id, text });
      setText("");
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't send.");
    }
  }

  async function removeComment(cid: string) {
    if (!window.confirm("Delete this comment?")) return;
    await post("comment-delete", { id: cid });
    setVersion((v) => v + 1);
  }

  const back = (
    <a href="/workspace/feed" onClick={(e) => { e.preventDefault(); go("/workspace/feed"); }} className={quiet}>
      <ArrowLeft size={15} aria-hidden /> Feed
    </a>
  );

  if (error && !data) return <div className="space-y-3">{back}<p className="text-[15px] text-muted">{error}</p></div>;
  if (!data) return <p className="text-sm text-fg-faint" role="status">Loading…</p>;

  return (
    <div className="space-y-4">
      {back}
      <PostCard p={data.post} linkToThread={false} onChange={(p) => (p ? setData({ ...data, post: p }) : go("/workspace/feed"))} />
      <ul className="space-y-3">
        {data.comments.map((c) => (
          <li key={c.id} className="flex gap-3 rounded-card border border-line bg-panel p-4">
            <Avatar code={c.code} version={c.avatar} name={c.name} size={30} />
            <div className="min-w-0 flex-1">
              <p className="text-sm"><span className="font-semibold text-fg">{c.name}</span>{c.pro && <ProBadge />} <span className="text-fg-faint">{when(c.at)}</span></p>
              <p className="mt-1 whitespace-pre-line text-[15px] text-fg-soft">{c.text}</p>
            </div>
            {c.mine ? (
              <button type="button" aria-label="Delete comment" onClick={() => void removeComment(c.id)} className={quiet}><Trash2 size={14} aria-hidden /></button>
            ) : (
              <button type="button" aria-label="Report comment" onClick={() => void report("comment", c.id)} className={quiet}><Flag size={14} aria-hidden /></button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="reply" className="block text-sm font-semibold text-fg">Add a comment</label>
        <textarea id="reply" rows={3} maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} className={field} />
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button type="submit" className={button} disabled={text.trim().length < 2}>Comment</button>
      </form>
    </div>
  );
}
