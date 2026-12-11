import { useEffect, useState, type FormEvent } from "react";
import { Copy } from "lucide-react";
import { get, post } from "./api";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const ghost = "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-fg-soft hover:text-fg";

type Tool = "rewrite" | "proposal" | "cover-letter";
const TOOLS: { id: Tool; name: string; blurb: string }[] = [
  { id: "rewrite", name: "Rewriter", blurb: "Fix grammar, change tone, shorten, simplify, or translate to English." },
  { id: "proposal", name: "Proposal writer", blurb: "A proposal built from the job post and your real experience." },
  { id: "cover-letter", name: "Cover letter", blurb: "A short cover letter from the job post and your experience." },
];
const MODES = [["grammar", "Fix grammar"], ["professional", "Professional"], ["friendly", "Friendly"], ["shorter", "Shorter"], ["simpler", "Simpler"], ["english", "To English"]] as const;
const PLATFORMS = [["upwork", "Upwork"], ["onlinejobs", "OnlineJobs.ph"], ["email", "Email"]] as const;

/** AI writing tools, with a daily allowance per member (api/_ai.ts). */
export default function AiTools() {
  const [tool, setTool] = useState<Tool>("rewrite");
  const [mode, setMode] = useState("professional");
  const [platform, setPlatform] = useState("upwork");
  const [input, setInput] = useState({ text: "", job: "", experience: "" });
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [quota, setQuota] = useState<{ used: number; limit: number } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    get<{ used: number; limit: number }>("ai-quota").then(setQuota, () => {});
  }, []);

  async function run(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const body = tool === "rewrite" ? { tool, mode, text: input.text } : { tool, platform, job: input.job, experience: input.experience };
      const d = await post<{ text: string; used: number; limit: number }>("ai", body);
      setOut(d.text);
      setQuota({ used: d.used, limit: d.limit });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    }
    setBusy(false);
  }

  const set = (k: keyof typeof input) => (e: { target: { value: string } }) => setInput({ ...input, [k]: e.target.value });

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold text-fg">AI tools</h1>
        {quota && <p className="text-xs text-fg-faint">{Math.max(0, quota.limit - quota.used)} of {quota.limit} left today</p>}
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="tablist" aria-label="AI tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === tool} onClick={() => { setTool(t.id); setOut(""); setError(""); }} className={`rounded-card border p-3 text-left ${t.id === tool ? "border-accent bg-accent/[0.07]" : "border-line bg-panel hover:border-accent/50"}`}>
            <span className="block font-semibold text-fg">{t.name}</span>
            <span className="block text-xs text-fg-faint">{t.blurb}</span>
          </button>
        ))}
      </div>

      <form onSubmit={run} className="space-y-3 rounded-card border border-line bg-panel p-4" role="tabpanel">
        {tool === "rewrite" ? (
          <>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How to rewrite">
              {MODES.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)} className={`${ghost} ${mode === id ? "border-accent text-accent-deep" : ""}`}>{label}</button>)}
            </div>
            <label htmlFor="ai-text" className="sr-only">Text to rewrite</label>
            <textarea id="ai-text" rows={7} maxLength={4000} placeholder="Paste the text" value={input.text} onChange={set("text")} className={field} />
          </>
        ) : (
          <>
            {tool === "proposal" && (
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Where you're applying">
                {PLATFORMS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={platform === id} onClick={() => setPlatform(id)} className={`${ghost} ${platform === id ? "border-accent text-accent-deep" : ""}`}>{label}</button>)}
              </div>
            )}
            <label htmlFor="ai-job" className="block text-sm font-semibold text-fg">The job post</label>
            <textarea id="ai-job" rows={6} maxLength={5000} value={input.job} onChange={set("job")} className={field} />
            <label htmlFor="ai-exp" className="block text-sm font-semibold text-fg">Your real experience</label>
            <textarea id="ai-exp" rows={4} maxLength={3000} placeholder="Tools you use, years, results. Only what's true: the AI won't add anything." value={input.experience} onChange={set("experience")} className={field} />
          </>
        )}
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={button}>{busy ? "Writing…" : "Write it"}</button>
      </form>

      {out && (
        <section aria-label="Result" className="space-y-2 rounded-card border border-accent/25 bg-accent/[0.05] p-4">
          <p className="whitespace-pre-line text-[15px] text-fg">{out}</p>
          <button type="button" onClick={() => navigator.clipboard?.writeText(out).then(() => setCopied(true), () => {})} className={ghost}>
            <Copy size={13} aria-hidden /> {copied ? "Copied" : "Copy"}
          </button>
          <p className="text-xs text-fg-faint">Check it before you send it: AI can get details wrong.</p>
        </section>
      )}
    </div>
  );
}
