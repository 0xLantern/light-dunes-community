import { useEffect, useState, type FormEvent } from "react";
import { get, post } from "./api";
import { passage, type BookFile, type Shown } from "./study-model";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const ghost = "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-fg-soft hover:text-fg";

type Version = "BSB" | "KJV";
const OTHER: Record<Version, Version> = { BSB: "KJV", KJV: "BSB" };
type Reply = { answer: string; views: string; in_scope: boolean; version: Version; translation: string; credit: string; references: Shown[]; used: number; limit: number };

/** One book file of the open translation, or null when it did not load. */
async function loadBook(version: Version, osis: string): Promise<BookFile | null> {
  try {
    const res = await fetch(`/bible/${version}/${encodeURIComponent(osis)}.json`);
    return res.ok ? ((await res.json()) as BookFile) : null;
  } catch {
    return null;
  }
}

/** The Bible study helper (Light Dunes docs/14). Verse text comes from /bible/, never from the AI. */
export default function Study() {
  const [question, setQuestion] = useState("");
  const [version, setVersion] = useState<Version>("BSB");
  const [reply, setReply] = useState<Reply | null>(null);
  const [books, setBooks] = useState<Record<string, BookFile | null>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [quota, setQuota] = useState<{ used: number; limit: number } | null>(null);

  useEffect(() => {
    get<{ used: number; limit: number }>("ai-quota").then(setQuota, () => {});
  }, []);

  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setOpen(null);
    setReply(null); // never leave an earlier answer under a new question's error
    try {
      const d = await post<Reply>("study", { question, version });
      const osisList = [...new Set(d.references.map((r) => r.osis))];
      const files = await Promise.all(osisList.map((o) => loadBook(d.version, o)));
      setBooks(Object.fromEntries(osisList.map((o, i) => [o, files[i]])));
      setReply(d);
      setQuota({ used: d.used, limit: d.limit });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold text-fg">Bible study</h1>
        {quota && <p className="text-xs text-fg-faint">{Math.max(0, quota.limit - quota.used)} of {quota.limit} left today</p>}
      </div>

      <form onSubmit={ask} className="space-y-3 rounded-card border border-line bg-panel p-4">
        <label htmlFor="study-q" className="block text-sm font-semibold text-fg">Your question</label>
        <textarea id="study-q" rows={3} maxLength={500} placeholder="For example: does the Bible say money is the root of all evil?" value={question} onChange={(e) => setQuestion(e.target.value)} className={field} />
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Bible translation">
          {(["BSB", "KJV"] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={version === v} onClick={() => setVersion(v)} className={`${ghost} ${version === v ? "border-accent text-accent-deep" : ""}`}>{v}</button>
          ))}
        </div>
        <p className="text-xs text-fg-faint">Your question is sent to Anthropic's Claude to write the answer. This app does not keep it.</p>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={button}>{busy ? "Thinking…" : "Ask"}</button>
      </form>

      {reply && (
        <section aria-label="Answer" className="space-y-4 rounded-card border border-accent/25 bg-accent/[0.05] p-4">
          <p className="whitespace-pre-line text-[15px] text-fg">{reply.answer}</p>
          {reply.in_scope && (
            <>
              {reply.views && (
                <div className="rounded-lg border border-line bg-panel p-3">
                  <h2 className="text-sm font-semibold text-fg">Christians read this differently</h2>
                  <p className="mt-1 whitespace-pre-line text-sm text-fg-soft">{reply.views}</p>
                </div>
              )}
              {reply.references.length === 0 && <p className="text-sm text-fg-soft">No passages could be shown for this answer.</p>}
              <ul className="space-y-3">
                {reply.references.map((r, i) => {
                  const book = books[r.osis] ?? null;
                  const p = passage(r, book);
                  const chapter = book?.[String(r.chapter)];
                  return (
                    <li key={i} className="rounded-lg border border-line bg-panel p-3">
                      <p className="text-sm font-semibold text-fg">{p.ref} <span className="font-normal text-fg-faint">{reply.version}</span></p>
                      {p.state === "ok" && (
                        <p className="mt-1 text-[15px] leading-relaxed text-fg">
                          {p.lines.map((l) => <span key={l.n}><sup className="mr-0.5 text-[11px] text-fg-faint">{l.n}</sup>{l.text} </span>)}
                        </p>
                      )}
                      {p.state === "missing" && <p className="mt-1 text-sm text-fg-soft">This verse is not in the {reply.version}. Switch to the {OTHER[reply.version]} to read it.</p>}
                      {p.state === "failed" && <p className="mt-1 text-sm text-fg-soft">Couldn't load this passage.</p>}
                      {r.why && <p className="mt-1 text-sm text-fg-soft">{r.why}</p>}
                      {chapter && (
                        <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} className={`${ghost} mt-2`}>
                          {open === i ? "Hide the chapter" : "Read the chapter"}
                        </button>
                      )}
                      {open === i && chapter && (
                        <p className="mt-2 text-[15px] leading-relaxed text-fg">
                          {Object.entries(chapter).map(([n, text]) => <span key={n}><sup className="mr-0.5 text-[11px] text-fg-faint">{n}</sup>{text} </span>)}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-fg-faint">AI wrote the answer and can be wrong. The verses are the exact text of the {reply.translation}. Talk it through with your pastor.</p>
              <p className="text-xs text-fg-faint">{reply.credit}</p>
            </>
          )}
        </section>
      )}
    </div>
  );
}
