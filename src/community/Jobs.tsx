import { useState, type FormEvent } from "react";
import { ExternalLink, Plus, Search, Trash2 } from "lucide-react";
import { newId, saveLabel, useDesk } from "./useDesk";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";

const slug = (q: string) => q.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Each board's own search page. Links out only: no scraping, so their terms
 * are respected and results are always current.
 */
const BOARDS: { name: string; note: string; url: (q: string) => string }[] = [
  { name: "OnlineJobs.ph", note: "Filipino VAs, long-term roles", url: (q) => `https://www.onlinejobs.ph/jobseekers/jobsearch?jobkeyword=${encodeURIComponent(q)}` },
  { name: "Upwork", note: "Freelance projects worldwide", url: (q) => `https://www.upwork.com/nx/search/jobs/?q=${encodeURIComponent(q)}` },
  { name: "LinkedIn", note: "Remote roles", url: (q) => `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(q)}&f_WT=2` },
  { name: "JobStreet PH", note: "Philippine employers", url: (q) => `https://ph.jobstreet.com/${slug(q)}-jobs` },
  { name: "Kalibrr", note: "Philippine tech and BPO", url: (q) => `https://www.kalibrr.com/home/te/${slug(q)}` },
];

/** Search the job boards in one go. */
export function Jobs() {
  const [q, setQ] = useState("virtual assistant");
  const [searched, setSearched] = useState("");
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Job listings</h1>
      <p className="text-[15px] text-muted">Type a role once and open each board's own results. Track what you apply for in the application tracker.</p>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); setSearched(q.trim()); }} className="flex gap-2">
        <label htmlFor="job-q" className="sr-only">Role or skill</label>
        <input id="job-q" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} className={field} />
        <button type="submit" disabled={!q.trim()} className={button}><Search size={14} aria-hidden /> Search</button>
      </form>
      {searched && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {BOARDS.map((b) => (
            <li key={b.name}>
              <a href={b.url(searched)} target="_blank" rel="noopener noreferrer" className="flex h-full items-center gap-3 rounded-card border border-line bg-panel p-4 hover:border-accent">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-fg">{b.name}</span>
                  <span className="block text-xs text-fg-faint">{b.note}</span>
                </span>
                <ExternalLink size={16} aria-hidden className="text-fg-faint" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Status = "saved" | "applied" | "interview" | "offer" | "rejected";
type Application = { id: string; company: string; role: string; link: string; status: Status; date: string; notes: string };
const STATUSES: { id: Status; label: string }[] = [
  { id: "saved", label: "Saved" },
  { id: "applied", label: "Applied" },
  { id: "interview", label: "Interview" },
  { id: "offer", label: "Offer" },
  { id: "rejected", label: "Rejected" },
];
const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** Every job the member is chasing, and where each one stands. */
export function Applications() {
  const { data, set, status, message } = useDesk<{ applications: Application[] }>("applications", { applications: [] });
  const [form, setForm] = useState({ company: "", role: "", link: "" });
  const counts = STATUSES.map((s) => ({ ...s, n: data.applications.filter((a) => a.status === s.id).length }));

  function add(e: FormEvent) {
    e.preventDefault();
    if (!form.company.trim() && !form.role.trim()) return;
    const link = form.link.trim() && !/^https?:\/\//.test(form.link.trim()) ? `https://${form.link.trim()}` : form.link.trim();
    set({ applications: [{ id: newId(), company: form.company.trim(), role: form.role.trim(), link, status: "applied", date: localToday(), notes: "" }, ...data.applications] });
    setForm({ company: "", role: "", link: "" });
  }
  const update = (id: string, patch: Partial<Application>) => set({ applications: data.applications.map((a) => (a.id === id ? { ...a, ...patch } : a)) });

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold text-fg">Application tracker</h1>
        <p className="text-xs text-fg-faint" role="status">{saveLabel(status, message)}</p>
      </div>
      <p className="text-sm text-fg-soft">{counts.map((c) => `${c.label} ${c.n}`).join(" · ")}</p>
      <form onSubmit={add} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <input aria-label="Company" maxLength={80} placeholder="Company or client" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className={field} />
        <input aria-label="Role" maxLength={80} placeholder="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={field} />
        <input aria-label="Job link" maxLength={500} placeholder="Job link (optional)" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} className={field} />
        <button type="submit" className={button}><Plus size={14} aria-hidden /> Add</button>
      </form>
      {data.applications.length === 0 ? (
        <p className="text-[15px] text-muted">Nothing tracked yet. Add each job when you apply, and update it as you hear back.</p>
      ) : (
        <ul className="space-y-2">
          {data.applications.map((a) => (
            <li key={a.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 font-semibold text-fg">
                  {a.role || "Role"} <span className="font-normal text-fg-faint">at {a.company || "—"} · {a.date}</span>
                </p>
                {a.link && <a href={a.link} target="_blank" rel="noopener noreferrer" aria-label="Open the job post" className="text-fg-faint hover:text-fg"><ExternalLink size={15} aria-hidden /></a>}
                <select aria-label="Status" value={a.status} onChange={(e) => update(a.id, { status: e.target.value as Status })} className="rounded-lg border border-line bg-canvas px-2 py-1 text-sm text-fg">
                  {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
                <button type="button" aria-label="Delete" onClick={() => set({ applications: data.applications.filter((x) => x.id !== a.id) })} className="grid size-8 place-items-center rounded-full text-fg-faint hover:text-fg"><Trash2 size={14} aria-hidden /></button>
              </div>
              <label className="sr-only" htmlFor={`n-${a.id}`}>Notes</label>
              <input id={`n-${a.id}`} maxLength={300} placeholder="Notes: interview date, rate offered, who you spoke to" value={a.notes} onChange={(e) => update(a.id, { notes: e.target.value })} className={`${field} text-sm`} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
