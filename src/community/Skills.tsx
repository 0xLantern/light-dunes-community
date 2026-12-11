import { useEffect, useMemo, useState } from "react";
import { get, post } from "./api";
import Avatar from "./Avatar";

type Listing = { name: string; code: string; title: string; detail: string; skills: string[]; availability: string; rate: string; verified: boolean; at: number;
  thanks: { id: string; by: string; text: string; at: number }[] };

const field = "w-full rounded-lg border border-line bg-panel px-3 py-2 text-[15px] font-normal text-fg";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const errorOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Members offer what they're good at; the owner verifies each one (api/_skills.ts). */
export default function Skills() {
  const [items, setItems] = useState<Listing[] | null>(null);
  const [mine, setMine] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState(false);
  const [canModerate, setCanModerate] = useState(false);

  const load = () =>
    get<{ items: Listing[]; mine: Listing | null; canModerate?: boolean }>("skills").then(
      (d) => { setItems(d.items); setMine(d.mine); setCanModerate(!!d.canModerate); },
      (e) => { setItems([]); setError(errorOf(e)); },
    );
  useEffect(() => { void load(); }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items ?? [];
    return (items ?? []).filter((l) => [l.name, l.title, l.detail, ...l.skills].join(" ").toLowerCase().includes(needle));
  }, [items, q]);

  async function remove() {
    if (!window.confirm("Remove your listing? You can add it again later, but it will need verifying again.")) return;
    setError("");
    try { await post("skill-remove", {}); await load(); } catch (e) { setError(errorOf(e)); }
  }

  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Skills</h1>
      <p className="text-[15px] text-muted">Find a trusted member who can help, or offer what you're good at. Every provider is verified before they appear.</p>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <section aria-label="Your listing" className="space-y-2 rounded-card border border-line bg-panel p-4">
        {editing ? (
          <ListingForm initial={mine} onSaved={() => { setEditing(false); void load(); }} onCancel={() => setEditing(false)} />
        ) : mine ? (
          <>
            <p className="text-sm font-semibold text-fg-soft">Your listing · {mine.verified ? <span className="text-accent">Verified</span> : "Waiting for verification"}</p>
            <p className="font-semibold text-fg">{mine.title}</p>
            {mine.thanks.length > 0 && <p className="text-sm text-fg-soft">{mine.thanks.length} thank-you note{mine.thanks.length === 1 ? "" : "s"}: "{mine.thanks[0].text}"</p>}
            <div className="flex gap-3 text-sm">
              <button type="button" onClick={() => setEditing(true)} className="font-semibold text-accent hover:underline">Edit</button>
              <button type="button" onClick={() => void remove()} className="text-fg-faint hover:text-red-600">Remove</button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[15px] text-fg">Good at something? Offer it to the community.</p>
            <button type="button" className={button} onClick={() => setEditing(true)}>Offer your skills</button>
          </div>
        )}
      </section>

      <label className="sr-only" htmlFor="skills-q">Search skills</label>
      <input id="skills-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by skill, e.g. design" className={`${field} max-w-sm`} />

      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-[15px] text-muted">{items.length === 0 ? "No verified providers yet." : "No one matches that search."}</p>
      ) : (
        <ul className="space-y-3">{shown.map((l) => <ProviderCard key={l.code} l={l} onSkill={setQ} canModerate={canModerate} onChange={() => void load()} />)}</ul>
      )}
    </div>
  );
}

function ProviderCard({ l, onSkill, canModerate, onChange }: { l: Listing; onSkill: (s: string) => void; canModerate: boolean; onChange: () => void }) {
  const [asking, setAsking] = useState(false);
  const [thanking, setThanking] = useState(false);
  const [note, setNote] = useState("");

  async function thank(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try { await post("skill-thanks", { code: l.code, text: note }); setNote(""); setThanking(false); onChange(); } catch (err) { setError(errorOf(err)); }
  }
  async function removeNote(id: string) {
    if (!window.confirm("Remove this note?")) return;
    try { await post("skill-thanks-delete", { code: l.code, id }); onChange(); } catch (err) { setError(errorOf(err)); }
  }
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"" | "sending" | "sent">("");
  const [error, setError] = useState("");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setError("");
    try {
      await post("skill-request", { code: l.code, message });
      setState("sent");
      setAsking(false);
      setMessage("");
    } catch (err) {
      setError(errorOf(err));
      setState("");
    }
  }

  return (
    <li className="space-y-2 rounded-card border border-line bg-panel p-4">
      <div className="flex items-center gap-3">
        <Avatar code={l.code} version={0} name={l.name} size={40} />
        <div className="min-w-0">
          <p className="font-semibold text-fg">{l.name} <span className="ml-1 rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">Verified</span></p>
          <h2 className="text-[15px] text-fg">{l.title}</h2>
        </div>
      </div>
      {l.detail && <p className="whitespace-pre-line text-sm text-fg">{l.detail}</p>}
      {l.skills.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Skills">
          {l.skills.map((s, i) => (
            <li key={`${s}-${i}`}><button type="button" onClick={() => onSkill(s)} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-fg-soft hover:text-fg">{s}</button></li>
          ))}
        </ul>
      )}
      <p className="text-sm text-fg-soft">
        {[l.availability && `Available: ${l.availability}`, l.rate && `Rate: ${l.rate}`].filter(Boolean).join(" · ")}
      </p>
      {l.thanks.length > 0 && (
        <ul className="space-y-1 border-l-2 border-accent/40 pl-3" aria-label="Thank-you notes">
          {l.thanks.map((x) => (
            <li key={x.id} className="text-sm text-fg-soft">
              "{x.text}" <span className="text-fg-faint">— {x.by}</span>
              {canModerate && <button type="button" onClick={() => void removeNote(x.id)} className="ml-2 text-xs text-fg-faint hover:text-red-600">Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {state === "sent" && <p className="text-sm text-accent" role="status">Sent. {l.name} will reply to you by email.</p>}
      {thanking && (
        <form onSubmit={(e) => void thank(e)} className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor={`thanks-${l.code}`}>Thank-you note</label>
          <input id={`thanks-${l.code}`} required maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`How did ${l.name} help?`} className={`${field} min-w-0 flex-1`} />
          <button type="submit" className={button}>Post note</button>
        </form>
      )}
      {asking ? (
        <form onSubmit={(e) => void send(e)} className="space-y-2">
          <label className="block space-y-1 text-sm font-semibold text-fg">
            <span>What do you need?</span>
            <textarea required maxLength={1000} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} className={field} />
          </label>
          <p className="text-xs text-fg-faint">We email this to {l.name} with your name and email address so they can reply.</p>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <div className="flex gap-3">
            <button type="submit" disabled={state === "sending"} className={button}>{state === "sending" ? "Sending…" : "Send request"}</button>
            <button type="button" onClick={() => setAsking(false)} className="text-sm text-fg-faint hover:text-fg">Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => { setAsking(true); setState(""); }} className={button}>Ask for help</button>
          <button type="button" onClick={() => setThanking((v) => !v)} className="text-sm font-semibold text-accent hover:underline">Say thanks</button>
        </div>
      )}
    </li>
  );
}

function ListingForm({ initial, onSaved, onCancel }: { initial: Listing | null; onSaved: () => void; onCancel: () => void }) {
  const [form, setForm] = useState({
    title: initial?.title ?? "",
    detail: initial?.detail ?? "",
    skills: initial?.skills.join(", ") ?? "",
    availability: initial?.availability ?? "",
    rate: initial?.rate ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("skill-save", { ...form, skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean) });
      onSaved();
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>What you offer</span>
        <input required maxLength={120} placeholder="e.g. Websites for churches" value={form.title} onChange={set("title")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Details (optional)</span>
        <textarea maxLength={1000} rows={3} value={form.detail} onChange={set("detail")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Skills, separated by commas (up to 8)</span>
        <input placeholder="Web, Design, Figma" value={form.skills} onChange={set("skills")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Availability (optional)</span>
        <input maxLength={120} placeholder="e.g. Weekends" value={form.availability} onChange={set("availability")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Rate (optional)</span>
        <input maxLength={60} placeholder="e.g. AED 100/hour, or Free for churches" value={form.rate} onChange={set("rate")} className={field} /></label>
      {!initial && <p className="text-xs text-fg-faint">The owner verifies each new listing before others can see it.</p>}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={busy} className={button}>{busy ? "Saving…" : "Save listing"}</button>
        <button type="button" onClick={onCancel} className="text-sm text-fg-faint hover:text-fg">Cancel</button>
      </div>
    </form>
  );
}
