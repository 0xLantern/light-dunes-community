import { useCallback, useEffect, useState } from "react";
import { fitToWebp } from "./imageResize";
import { AUDIENCE } from "./Courses";
import { BookingExtras, DayTools } from "./AdminDeals";
import { HostingTools, InvoiceTools, type Detail, type HostPrep, type Invoice } from "./AdminHosting";

// The owner's side of courses and workshops at /admin (api/_courses.ts, api/_workshops.ts,
// api/_bookings.ts, api/_outreach.ts).

const API = "/api/community";
export const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
export const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60";
export const small = "text-sm font-semibold text-accent hover:underline";

type Quiz = { q: string; options: string[]; answer: number; why?: string };
type Lesson = { id: string; title: string; body: string; video?: string; worksheet?: string; quiz?: Quiz[]; bodyAr?: string };
type Course = { slug: string; title: string; summary: string; audience: string; level: string; minutes: number; published: boolean; lessons: Lesson[]; titleAr?: string; summaryAr?: string };

export function useOwner(secret: string) {
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  const read = useCallback(async <T,>(action: string): Promise<T | null> => {
    const r = await fetch(`${API}?action=${action}`, { headers: { authorization: `Bearer ${secret}` } });
    return r.ok ? ((await r.json()) as T) : null;
  }, [secret]);
  const send = async (action: string, body: unknown): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> => {
    const r = await fetch(`${API}?action=${action}`, { method: "POST", headers, body: JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: r.ok, error: typeof data.error === "string" ? data.error : undefined, data };
  };
  return { read, send };
}

type Funnel = { views: number; started: number; finished: number; requests: number; booked: number };
const FUNNEL = ["views", "started", "finished", "requests", "booked"] as const;

const blank = (): Course => ({ slug: "", title: "", summary: "", audience: "everyone", level: "beginner", minutes: 30, published: false, lessons: [{ id: "", title: "", body: "" }] });

/** Edits one course: details, then each lesson with optional video, worksheet and quiz. */
function CourseEditor({ start, secret, onDone }: { start: Course; secret: string; onDone: () => void }) {
  const { send } = useOwner(secret);
  const [c, setC] = useState<Course>(start);
  const [error, setError] = useState("");
  const isNew = !start.slug;
  const setLesson = (i: number, l: Partial<Lesson>) => setC({ ...c, lessons: c.lessons.map((x, j) => (j === i ? { ...x, ...l } : x)) });
  const move = (i: number, d: number) => {
    const ls = [...c.lessons];
    [ls[i], ls[i + d]] = [ls[i + d], ls[i]];
    setC({ ...c, lessons: ls });
  };
  async function save() {
    setError("");
    const r = await send("course-save", c);
    if (r.ok) onDone(); else setError(r.error ?? "Couldn't save.");
  }
  return (
    <div className="space-y-4 rounded-card border border-accent p-4">
      <p className="rounded-lg bg-panel p-3 text-sm text-fg-soft">The title and summary show on public pages and in link previews. Keep faith wording inside the lessons, which need sign-in.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold text-fg">Title<input maxLength={80} value={c.title} onChange={(e) => setC({ ...c, title: e.target.value })} className={field} /></label>
        <label className="text-sm font-semibold text-fg">Web name<input disabled={!isNew} maxLength={40} placeholder="ai-for-teams" value={c.slug}
          onChange={(e) => setC({ ...c, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} className={field} /></label>
        <label className="text-sm font-semibold text-fg sm:col-span-2">Summary<textarea rows={2} maxLength={300} value={c.summary} onChange={(e) => setC({ ...c, summary: e.target.value })} className={field} /></label>
        <label className="text-sm font-semibold text-fg">Arabic title (optional)<input dir="rtl" lang="ar" maxLength={100} value={c.titleAr ?? ""} onChange={(e) => setC({ ...c, titleAr: e.target.value })} className={field} /></label>
        <label className="text-sm font-semibold text-fg">Arabic summary (optional)<textarea dir="rtl" lang="ar" rows={2} maxLength={300} value={c.summaryAr ?? ""} onChange={(e) => setC({ ...c, summaryAr: e.target.value })} className={field} /></label>
        <label className="text-sm font-semibold text-fg">For<select value={c.audience} onChange={(e) => setC({ ...c, audience: e.target.value })} className={field}>
          {Object.entries(AUDIENCE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="text-sm font-semibold text-fg">Level<select value={c.level} onChange={(e) => setC({ ...c, level: e.target.value })} className={field}>
          <option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></label>
        <label className="text-sm font-semibold text-fg">Minutes in total<input type="number" min={0} max={600} value={c.minutes} onChange={(e) => setC({ ...c, minutes: Number(e.target.value) })} className={field} /></label>
        <label className="flex items-center gap-2 self-end text-sm font-semibold text-fg"><input type="checkbox" checked={c.published} onChange={(e) => setC({ ...c, published: e.target.checked })} /> Published</label>
      </div>

      <ol className="space-y-4">
        {c.lessons.map((l, i) => (
          <li key={i} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-fg-soft">Lesson {i + 1}{i === 0 ? " · open to everyone" : ""}</span>
              <span className="ml-auto flex gap-3">
                {i > 0 && <button type="button" className={small} onClick={() => move(i, -1)}>Up</button>}
                {i < c.lessons.length - 1 && <button type="button" className={small} onClick={() => move(i, 1)}>Down</button>}
                {c.lessons.length > 1 && <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setC({ ...c, lessons: c.lessons.filter((_, j) => j !== i) })}>Remove</button>}
              </span>
            </div>
            <input aria-label={`Lesson ${i + 1} title`} placeholder="Title" maxLength={80} value={l.title} onChange={(e) => setLesson(i, { title: e.target.value })} className={field} />
            <textarea aria-label={`Lesson ${i + 1} text`} placeholder="Lesson text. Blank lines start new paragraphs." rows={6} maxLength={20000} value={l.body} onChange={(e) => setLesson(i, { body: e.target.value })} className={field} />
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-accent">Arabic text (optional){l.bodyAr ? " · added" : ""}</summary>
              <textarea aria-label={`Lesson ${i + 1} Arabic text`} dir="rtl" lang="ar" rows={5} maxLength={20000} value={l.bodyAr ?? ""} onChange={(e) => setLesson(i, { bodyAr: e.target.value })} className={`${field} mt-2`} />
            </details>
            <div className="grid gap-2 sm:grid-cols-2">
              <input aria-label={`Lesson ${i + 1} video`} placeholder="YouTube or Vimeo link (optional)" value={l.video ?? ""} onChange={(e) => setLesson(i, { video: e.target.value })} className={field} />
              <input aria-label={`Lesson ${i + 1} worksheet`} placeholder="Worksheet link, https (optional)" value={l.worksheet ?? ""} onChange={(e) => setLesson(i, { worksheet: e.target.value })} className={field} />
            </div>
            <div className="space-y-2">
              {(l.quiz ?? []).map((q, k) => (
                <fieldset key={k} className="space-y-1 rounded-lg bg-panel p-2">
                  <legend className="sr-only">Question {k + 1}</legend>
                  <input aria-label={`Question ${k + 1}`} placeholder="Question" maxLength={200} value={q.q} className={field}
                    onChange={(e) => setLesson(i, { quiz: l.quiz!.map((x, m) => (m === k ? { ...x, q: e.target.value } : x)) })} />
                  {q.options.map((o, n) => (
                    <label key={n} className="flex items-center gap-2 text-sm text-fg-soft">
                      <input type="radio" name={`ans-${i}-${k}`} checked={q.answer === n} aria-label="Right answer"
                        onChange={() => setLesson(i, { quiz: l.quiz!.map((x, m) => (m === k ? { ...x, answer: n } : x)) })} />
                      <input aria-label={`Option ${n + 1}`} placeholder={`Option ${n + 1}`} maxLength={120} value={o} className={field}
                        onChange={(e) => setLesson(i, { quiz: l.quiz!.map((x, m) => (m === k ? { ...x, options: x.options.map((y, p) => (p === n ? e.target.value : y)) } : x)) })} />
                    </label>
                  ))}
                  <input aria-label={`Question ${k + 1} explanation`} placeholder="Why the right answer is right (shown after a wrong answer, optional)" maxLength={300} value={q.why ?? ""} className={field}
                    onChange={(e) => setLesson(i, { quiz: l.quiz!.map((x, m) => (m === k ? { ...x, why: e.target.value } : x)) })} />
                  <div className="flex gap-3">
                    {q.options.length < 4 && <button type="button" className={small} onClick={() => setLesson(i, { quiz: l.quiz!.map((x, m) => (m === k ? { ...x, options: [...x.options, ""] } : x)) })}>Add option</button>}
                    <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setLesson(i, { quiz: l.quiz!.filter((_, m) => m !== k) })}>Remove question</button>
                  </div>
                </fieldset>
              ))}
              {(l.quiz?.length ?? 0) < 5 && <button type="button" className={small} onClick={() => setLesson(i, { quiz: [...(l.quiz ?? []), { q: "", options: ["", ""], answer: 0 }] })}>Add a quiz question</button>}
              {!!l.quiz?.length && <p className="text-xs text-fg-faint">Pick the right answer with the round button. The lesson counts as done once every answer is right.</p>}
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className={small} onClick={() => setC({ ...c, lessons: [...c.lessons, { id: "", title: "", body: "" }] })}>Add a lesson</button>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex gap-3">
        <button type="button" className={button} onClick={() => void save()}>Save course</button>
        <button type="button" className="text-sm text-fg-faint hover:text-fg" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/** Courses with their numbers, and the editor. */
export function CoursesAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [courses, setCourses] = useState<Course[]>([]);
  const [stats, setStats] = useState<Record<string, Funnel>>({});
  const [editing, setEditing] = useState<Course | null>(null);
  const load = useCallback(() => {
    void read<{ items: Course[] }>("courses").then((d) => d && setCourses(d.items));
    void read<{ items: (Funnel & { slug: string })[] }>("course-stats").then((d) => d && setStats(Object.fromEntries(d.items.map((s) => [s.slug, s]))));
  }, [read]);
  useEffect(load, [load]);
  async function remove(c: Course) {
    if (!window.confirm(`Delete "${c.title}"? Members' progress stays, but the course and its lessons go.`)) return;
    await send("course-delete", { slug: c.slug });
    load();
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details open={!!editing}>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Free courses ({courses.length})</summary>
        <div className="mt-3 space-y-3">
          {editing ? <CourseEditor start={editing} secret={secret} onDone={() => { setEditing(null); load(); }} /> : (
            <>
              <table className="w-full text-left text-sm">
                <thead className="text-fg-faint"><tr><th className="py-1">Course</th><th>Views</th><th>Started</th><th>Finished</th><th>Requests</th><th>Booked</th><th /></tr></thead>
                <tbody>
                  {courses.map((c) => (
                    <tr key={c.slug} className="border-t border-line">
                      <td className="py-2"><a href={`/courses/${c.slug}`} className="font-semibold text-fg hover:underline">{c.title}</a>{!c.published && <span className="ml-2 text-xs text-fg-faint">Draft</span>}</td>
                      {FUNNEL.map((k) => <td key={k}>{stats[c.slug]?.[k] ?? 0}</td>)}
                      <td className="space-x-3 text-right">
                        <button type="button" className={small} onClick={() => setEditing(c)}>Edit</button>
                        <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => void remove(c)}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className={button} onClick={() => setEditing(blank())}>New course</button>
            </>
          )}
        </div>
      </details>
    </section>
  );
}

type Req = {
  id: string; name: string; email: string; phone: string; org: string; orgType: string; city: string; size: number; dates: string;
  format: string; course: string; courseTitle: string; message: string; note: string; status: string; at: number;
  token?: string; dateId?: string; ref?: string;
  proposal?: { format: string; length: string; size: string; price: string; includes: string; acceptedAt?: number; addons?: { id: string; name: string; price: number }[] };
  booking?: { title: string; when: number; place: string; prep: string; days?: number[] };
  addons?: { id: string; name: string; price: number }[];
  credits?: { number: number; date: string; amount: number; reason: string }[];
  costs?: { label: string; amount: number }[];
  cotrainer?: { name: string; email: string; token: string };
  homework?: { text: string; at: number };
  eraseAsked?: number;
  erased?: number;
  materials?: { label: string; url: string }[];
  hostPrep?: HostPrep;
  invoice?: Invoice;
  reschedule?: { date: string; slot: string; note: string; at: number };
  code?: { code: string; kind: "promo" | "sponsor"; sponsor?: { name: string; email: string } };
  access?: string;
  terms?: { name: string; at: number };
  cancel?: { at: number; percent: number; fee: number | null; reason: string };
  trip?: { venue: string; parking: string; contact: string; equipment: string; arrival: string; done: string[] };
};
type OpenDate = { id: string; date: string; slot: string; booked?: string };
const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const hostLink = (token?: string) => (token ? `${window.location.origin}/workshops/booking?t=${token}` : "");

/** One request's proposal, booking, materials, attendees, feedback and certificates. */
function BookingTools({ r, secret, onChange }: { r: Req; secret: string; onChange: () => void }) {
  const { read, send } = useOwner(secret);
  const [p, setP] = useState({ ...(r.proposal ?? { format: "", length: "", size: r.size ? String(r.size) : "", price: "Free", includes: "" }), addons: (r.proposal?.addons ?? []).map((a) => a.id) });
  const [catalog, setCatalog] = useState<{ id: string; name: string; price: number }[]>([]);
  const [tiers, setTiers] = useState<{ upTo: number; price: number }[]>([]);
  const [currency, setCurrency] = useState("");
  useEffect(() => {
    void read<{ items: { id: string; name: string; price: number }[] }>("addons").then((d) => d && setCatalog(d.items));
    void read<{ tiers: { upTo: number; price: number }[] }>("prices").then((d) => d && setTiers(d.tiers));
    void read<{ currency: string }>("invoice-settings").then((d) => d && setCurrency(d.currency));
  }, [read]);
  const sizePrice = tiers.find((x) => x.upTo >= (parseInt(p.size, 10) || 0));
  const [b, setB] = useState({ title: r.booking?.title ?? r.courseTitle ?? "", when: r.booking ? localInput(r.booking.when) : "", place: r.booking?.place ?? "", prep: r.booking?.prep ?? "", days: (r.booking?.days ?? []).map(localInput) });
  const [materials, setMaterials] = useState((r.materials ?? []).map((m) => `${m.label} | ${m.url}`).join("\n"));
  const [detail, setDetail] = useState<Detail | null>(null);
  const [msg, setMsg] = useState("");
  const loadDetail = useCallback(() => { if (r.booking) void read<Detail>(`workshop-detail&id=${r.id}`).then(setDetail); }, [r.id, r.booking, read]);
  useEffect(loadDetail, [loadDetail]);
  async function act(action: string, body: Record<string, unknown>, done: string) {
    setMsg("");
    const res = await send(action, { id: r.id, ...body });
    setMsg(res.ok ? done : res.error ?? "That didn't work.");
    if (res.ok) onChange();
    return res;
  }
  const saveMaterials = () => act("workshop-materials-save", {
    materials: materials.split("\n").map((l) => l.split("|").map((s) => s.trim())).filter(([l, u]) => l && u).map(([label, url]) => ({ label, url })),
  }, "Materials saved. Only people who signed in at the door can see them.");
  const certs = async () => {
    const res = await act("workshop-certs", {}, "");
    if (res.ok) setMsg(`${Number(res.data?.issued) || 0} new certificates sent.`);
  };
  const label = "block text-sm font-semibold text-fg";
  return (
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer font-semibold text-accent">Proposal and booking{r.booking ? ` · ${new Date(r.booking.when).toLocaleDateString()}` : r.proposal?.acceptedAt ? " · proposal accepted" : r.proposal ? " · proposal sent" : ""}</summary>
      <div className="mt-3 space-y-4">
        {r.token && <label className={label}>Host's private page<input readOnly value={hostLink(r.token)} onFocus={(e) => e.target.select()} className={field} /></label>}
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act("proposal-save", p, "Proposal saved. Send the host their page link."); }}>
          <p className="font-semibold text-fg sm:col-span-2">Proposal {r.proposal?.acceptedAt && <span className="text-accent">· accepted {new Date(r.proposal.acceptedAt).toLocaleDateString()}</span>}</p>
          <label className={label}>Format<input value={p.format} maxLength={80} placeholder="Half day" onChange={(e) => setP({ ...p, format: e.target.value })} className={field} /></label>
          <label className={label}>Length<input value={p.length} maxLength={40} placeholder="3 hours" onChange={(e) => setP({ ...p, length: e.target.value })} className={field} /></label>
          <label className={label}>Group size<input value={p.size} maxLength={40} onChange={(e) => setP({ ...p, size: e.target.value })} className={field} /></label>
          <label className={label}>Price<input value={p.price} maxLength={60} onChange={(e) => setP({ ...p, price: e.target.value })} className={field} />
            {sizePrice && <button type="button" className={`${small} mt-1`} onClick={() => setP((q) => ({ ...q, price: `${currency} ${sizePrice.price}`.trim() }))}>Use {currency} {sizePrice.price} (up to {sizePrice.upTo} people)</button>}</label>
          {catalog.length > 0 && (
            <fieldset className="sm:col-span-2">
              <legend className="text-sm font-semibold text-fg">Offer add-ons</legend>
              <div className="flex flex-wrap gap-x-4">{catalog.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-fg-soft"><input type="checkbox" checked={p.addons.includes(a.id)} onChange={(e) => { const on = e.target.checked; setP((q) => ({ ...q, addons: on ? [...q.addons, a.id] : q.addons.filter((x) => x !== a.id) })); }} /> {a.name} ({a.price})</label>
              ))}</div>
              {!!r.addons?.length && <p className="text-fg-soft">The host picked: {r.addons.map((a) => a.name).join(", ")}</p>}
            </fieldset>
          )}
          <label className={`${label} sm:col-span-2`}>What's included<textarea rows={2} maxLength={1000} value={p.includes} onChange={(e) => setP({ ...p, includes: e.target.value })} className={field} /></label>
          <div><button type="submit" className={button}>Save proposal</button></div>
        </form>
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act("workshop-book", { ...b, when: new Date(b.when).getTime(), days: b.days.filter(Boolean).map((d) => new Date(d).getTime()) }, "Booked. The host has been emailed."); }}>
          <p className="font-semibold text-fg sm:col-span-2">Booking</p>
          <label className={label}>Title<input required value={b.title} maxLength={100} onChange={(e) => setB({ ...b, title: e.target.value })} className={field} /></label>
          <label className={label}>Date and time<input required type="datetime-local" value={b.when} onChange={(e) => setB({ ...b, when: e.target.value })} className={field} /></label>
          {b.days.map((d, i) => (
            <label key={i} className={label}>Day {i + 2}<span className="flex gap-2"><input type="datetime-local" value={d} onChange={(e) => setB({ ...b, days: b.days.map((x, j) => (j === i ? e.target.value : x)) })} className={field} />
              <button type="button" aria-label={`Remove day ${i + 2}`} className="text-red-600" onClick={() => setB({ ...b, days: b.days.filter((_, j) => j !== i) })}>×</button></span></label>
          ))}
          {b.days.length < 4 && <div className="sm:col-span-2"><button type="button" className={small} onClick={() => setB({ ...b, days: [...b.days, ""] })}>Add another day</button></div>}
          <label className={`${label} sm:col-span-2`}>Place<input value={b.place} maxLength={200} onChange={(e) => setB({ ...b, place: e.target.value })} className={field} /></label>
          <label className={`${label} sm:col-span-2`}>What to prepare<textarea rows={2} maxLength={1000} value={b.prep} onChange={(e) => setB({ ...b, prep: e.target.value })} className={field} /></label>
          <div><button type="submit" className={button} onClick={(e) => { if (!window.confirm(`Email ${r.email} the booking details?`)) e.preventDefault(); }}>{r.booking ? "Update and email the host" : "Book and email the host"}</button></div>
        </form>
        {r.booking && (
          <>
            <div className="space-y-2">
              <p className="font-semibold text-fg">Slides and handouts</p>
              <textarea rows={3} aria-label="Materials, one per line: label | https link" placeholder={"Slides | https://…\nWorksheet | https://…"} value={materials} onChange={(e) => setMaterials(e.target.value)} className={field} />
              <button type="button" className={small} onClick={() => void saveMaterials()}>Save materials</button>
            </div>
            {detail && (
              <div className="space-y-1">
                <p className="font-semibold text-fg">{detail.attendees.length} signed in{detail.feedback.count > 0 && ` · feedback ${detail.feedback.average}/5 from ${detail.feedback.count}`}</p>
                {detail.attendees.length > 0 && <p className="text-fg-soft">{detail.attendees.map((a) => a.name).join(", ")}</p>}
                {detail.feedback.answers.filter((a) => a.useful || a.improve).map((a, i) => (
                  <p key={i} className="text-fg-soft">{a.rating}/5 · {a.useful && `Useful: ${a.useful}`} {a.improve && `· Better: ${a.improve}`}</p>
                ))}
                {detail.attendees.length > 0 && <button type="button" className={small} onClick={() => void certs()}>Send certificates to attendees</button>}
              </div>
            )}
            {r.reschedule && (
              <div className="space-y-1 rounded-lg border border-accent p-3">
                <p className="font-semibold text-fg">The host asked to move it to {r.reschedule.date} ({r.reschedule.slot})</p>
                {r.reschedule.note && <p className="text-fg-soft">“{r.reschedule.note}”</p>}
                <div className="flex gap-3">
                  <button type="button" className={small} onClick={() => { if (window.confirm(`Move the workshop to ${r.reschedule!.date} and email ${r.email}?`)) void act("reschedule-decide", { approve: true }, "Moved. The host has been emailed."); }}>Approve</button>
                  <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => { if (window.confirm(`Decline and email ${r.email}?`)) void act("reschedule-decide", { approve: false }, "Declined. The host has been emailed."); }}>Decline</button>
                </div>
              </div>
            )}
            {detail?.testimonialReady && (
              <p className="text-fg-soft">The team rated it {detail.feedback.average}/5.{" "}
                <button type="button" className={small} onClick={() => { if (window.confirm(`Email ${r.email} a link to write a testimonial?`)) void act("testimonial-request", {}, "Testimonial request sent.").then(loadDetail); }}>Ask the host for a testimonial</button>
              </p>
            )}
            <HostingTools r={r} secret={secret} detail={detail} reload={loadDetail} />
            <DayTools r={r} secret={secret} access={detail?.access ?? []} experiences={detail?.experiences ?? []} />
            <BookingExtras r={r} secret={secret} onChange={onChange} />
          </>
        )}
        {!r.booking && r.hostPrep && <HostingTools r={r} secret={secret} detail={null} reload={loadDetail} />}
        {(r.booking || r.proposal) && <InvoiceTools r={r} secret={secret} onChange={onChange} />}
        {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
      </div>
    </details>
  );
}
const STATUSES = ["new", "contacted", "booked", "done", "declined", "cancelled"];

/** Workshop requests: status, private notes, and a one-time testimonial link. */
export function WorkshopRequests({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [items, setItems] = useState<Req[]>([]);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [dates, setDates] = useState<Record<string, OpenDate>>({});
  const load = useCallback(() => {
    void read<{ items: Req[] }>("workshop-requests").then((d) => d && setItems(d.items));
    void read<{ items: OpenDate[] }>("wdates").then((d) => d && setDates(Object.fromEntries(d.items.map((x) => [x.id, x]))));
  }, [read]);
  useEffect(load, [load]);
  const update = async (id: string, patch: { status?: string; note?: string }) => { await send("workshop-request-update", { id, ...patch }); load(); };
  async function link(id: string) {
    const r = await send("testimonial-link", { id });
    if (typeof r.data?.url === "string") setLinks({ ...links, [id]: r.data.url });
  }
  const open = items.filter((r) => r.status === "new").length;
  const [board, setBoard] = useState(false);
  const [drag, setDrag] = useState("");
  async function erase(r: Req) {
    if (!window.confirm(`Erase ${r.name}'s personal details (name, email, phone, notes, access needs, survey answers, walk-ins and the host link) from ${r.org}? Invoices stay for the accounts. This can't be undone.`)) return;
    const res = await send("request-erase", { id: r.id });
    if (!res.ok) window.alert(res.error ?? "That didn't work.");
    load();
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details open={open > 0}>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Workshop requests ({open} new, {items.length} in all)</summary>
        <button type="button" className={`${small} mt-3`} aria-pressed={board} onClick={() => setBoard(!board)}>{board ? "Show as a list" : "Show as a board"}</button>
        {board && (
          <div className="mt-3 grid gap-3 overflow-x-auto sm:grid-cols-3 lg:grid-cols-6">
            {STATUSES.map((s) => (
              <div key={s} className="min-h-24 space-y-2 rounded-lg border border-line bg-panel p-2" onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const id = drag; setDrag(""); if (id && items.find((x) => x.id === id)?.status !== s) void update(id, { status: s }); }}>
                <p className="text-xs font-semibold uppercase tracking-wide text-fg-faint">{s} ({items.filter((r) => r.status === s).length})</p>
                {items.filter((r) => r.status === s).map((r) => (
                  <div key={r.id} draggable onDragStart={() => setDrag(r.id)} className="cursor-grab rounded-lg border border-line bg-canvas p-2 text-sm">
                    <p className="font-semibold text-fg">{r.org}</p>
                    <p className="text-fg-faint">{r.booking ? new Date(r.booking.when).toLocaleDateString() : new Date(r.at).toLocaleDateString()}</p>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        <ul className={`mt-3 space-y-3 ${board ? "hidden" : ""}`}>
          {items.map((r) => (
            <li key={r.id} className="space-y-2 rounded-card border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-lg font-semibold text-fg">{r.org}</span>
                <span className="text-fg-faint">{r.orgType} · {r.city || "city not given"} · {r.size || "?"} people · {r.format}</span>
                <select aria-label="Status" value={r.status} onChange={(e) => void update(r.id, { status: e.target.value })} className="ml-auto rounded-lg border border-line bg-canvas px-2 py-1">
                  {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <p className="text-fg">{r.name} · <a href={`mailto:${r.email}`} className="text-accent hover:underline">{r.email}</a>{r.phone && ` · ${r.phone}`}</p>
              <p className="text-fg-soft">{[r.courseTitle && `Course: ${r.courseTitle}`, r.dateId && dates[r.dateId] && `Open date: ${dates[r.dateId].date} (${dates[r.dateId].slot})`, r.dates && `Dates: ${r.dates}`, r.ref && "Referred by a member", new Date(r.at).toLocaleDateString()].filter(Boolean).join(" · ")}</p>
              {r.message && <p className="whitespace-pre-line text-fg-soft">{r.message}</p>}
              {(r.code || r.access || r.terms || r.cancel) && (
                <p className="text-fg-soft">{[
                  r.code && (r.code.kind === "sponsor" ? `Sponsor code ${r.code.code} (${r.code.sponsor?.name})` : `Promo code ${r.code.code}`),
                  r.access && `Access: ${r.access}`,
                  r.terms && `Terms accepted by ${r.terms.name}, ${new Date(r.terms.at).toLocaleDateString()}`,
                ].filter(Boolean).join(" · ")}
                {r.cancel && <span className="block text-red-600">Cancelled by the host {new Date(r.cancel.at).toLocaleDateString()} · fee {r.cancel.percent}%{r.cancel.reason ? ` · “${r.cancel.reason}”` : ""}</span>}</p>
              )}
              {r.eraseAsked && !r.erased && (
                <p className="flex flex-wrap items-center gap-2 rounded-lg border border-red-300 p-2 text-fg">The host asked us to delete their data ({new Date(r.eraseAsked).toLocaleDateString()}).
                  <button type="button" className="text-sm font-semibold text-red-600 hover:underline" onClick={() => void erase(r)}>Erase personal data</button></p>
              )}
              {r.erased && <p className="text-fg-faint">Personal data erased {new Date(r.erased).toLocaleDateString()}.</p>}
              <textarea aria-label="Private notes" placeholder="Private notes" rows={2} defaultValue={r.note} onBlur={(e) => e.target.value !== r.note && void update(r.id, { note: e.target.value })} className={field} />
              {r.status !== "declined" && r.status !== "cancelled" && <BookingTools r={r} secret={secret} onChange={load} />}
              {r.status === "done" && (links[r.id]
                ? <label className="block text-fg-soft">Send this to the host (works once, for 60 days)<input readOnly value={links[r.id]} onFocus={(e) => e.target.select()} className={field} /></label>
                : <button type="button" className={small} onClick={() => void link(r.id)}>Get a testimonial link</button>)}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

type Testi = { id: string; name: string; role: string; org: string; quote: string; rating: number; approved: boolean; featured?: boolean };

/** Testimonials from hosts: approve before they show on /workshops. */
export function TestimonialsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [items, setItems] = useState<Testi[]>([]);
  const load = useCallback(() => { void read<{ items: Testi[] }>("testimonials").then((d) => d && setItems(d.items)); }, [read]);
  useEffect(load, [load]);
  async function review(x: Testi, approve: boolean) {
    if (!approve && !window.confirm(`Delete ${x.name}'s testimonial? This can't be undone.`)) return;
    await send("testimonial-review", { id: x.id, approve });
    load();
  }
  const waiting = items.filter((x) => !x.approved).length;
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details open={waiting > 0}>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Testimonials ({waiting} waiting)</summary>
        <ul className="mt-3 space-y-2">
          {items.map((x) => (
            <li key={x.id} className="space-y-1 rounded-card border border-line p-3 text-sm">
              <p className="text-fg">“{x.quote}”</p>
              <p className="text-fg-faint">{x.name}{x.role && `, ${x.role}`} · {x.org} · {x.rating}/5 {x.approved && "· shown publicly"}{x.featured && " · on /reviews"}</p>
              <div className="flex gap-3">
                {!x.approved && <button type="button" className={small} onClick={() => void review(x, true)}>Approve</button>}
                {x.approved && <button type="button" className={small} onClick={() => void send("testimonial-feature", { id: x.id, on: !x.featured }).then(load)}>{x.featured ? "Take off /reviews" : "Feature on /reviews"}</button>}
                <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => void review(x, false)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

type Content = { intro: string; formats: { name: string; length: string; detail: string }[]; past: { id: string; title: string; org: string; date: string; photo?: boolean }[] };

/** The workshops page: intro, formats, and past workshops with a photo each. */
export function WorkshopContentAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [c, setC] = useState<Content>({ intro: "", formats: [], past: [] });
  const [status, setStatus] = useState("");
  // The public read is the same content, with photo flags.
  useEffect(() => { void read<Content>("workshops-page").then((d) => d && setC({ intro: d.intro, formats: d.formats, past: d.past })); }, [read]);
  async function save() {
    const r = await send("workshop-content-save", c);
    if (r.ok && r.data?.content) setC(r.data.content as Content);
    setStatus(r.ok ? "Saved." : r.error ?? "Couldn't save.");
  }
  async function photo(id: string, file: File) {
    const r = await send("workshop-photo-add", { id, image: await fitToWebp(file, 1000) });
    setStatus(r.ok ? "Photo added." : r.error ?? "Couldn't add the photo.");
    if (r.ok) setC({ ...c, past: c.past.map((p) => (p.id === id ? { ...p, photo: true } : p)) });
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Workshops page</summary>
        <div className="mt-3 space-y-3">
          <label className="block text-sm font-semibold text-fg">Intro<textarea rows={3} maxLength={1500} value={c.intro} onChange={(e) => setC({ ...c, intro: e.target.value })} className={field} /></label>
          <p className="text-sm font-semibold text-fg">Formats</p>
          {c.formats.map((f, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
              <input aria-label="Format name" placeholder="Half day" value={f.name} onChange={(e) => setC({ ...c, formats: c.formats.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} className={field} />
              <input aria-label="Length" placeholder="3 hours" value={f.length} onChange={(e) => setC({ ...c, formats: c.formats.map((x, j) => (j === i ? { ...x, length: e.target.value } : x)) })} className={field} />
              <input aria-label="Detail" placeholder="What it covers" value={f.detail} onChange={(e) => setC({ ...c, formats: c.formats.map((x, j) => (j === i ? { ...x, detail: e.target.value } : x)) })} className={field} />
              <button type="button" className="text-sm text-red-600" onClick={() => setC({ ...c, formats: c.formats.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          {c.formats.length < 6 && <button type="button" className={small} onClick={() => setC({ ...c, formats: [...c.formats, { name: "", length: "", detail: "" }] })}>Add a format</button>}
          <p className="text-sm font-semibold text-fg">Past workshops</p>
          {c.past.map((p, i) => (
            <div key={p.id || i} className="grid items-center gap-2 sm:grid-cols-[2fr_2fr_1fr_auto_auto]">
              <input aria-label="Workshop title" placeholder="AI for admins" value={p.title} onChange={(e) => setC({ ...c, past: c.past.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} className={field} />
              <input aria-label="Host" placeholder="Host organisation" value={p.org} onChange={(e) => setC({ ...c, past: c.past.map((x, j) => (j === i ? { ...x, org: e.target.value } : x)) })} className={field} />
              <input aria-label="Date" type="date" value={p.date} onChange={(e) => setC({ ...c, past: c.past.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)) })} className={field} />
              {p.id ? (
                <label className={`${small} cursor-pointer`}>{p.photo ? "Change photo" : "Add photo"}
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void photo(p.id, f); }} /></label>
              ) : <span className="text-xs text-fg-faint">Save, then add a photo</span>}
              <button type="button" className="text-sm text-red-600" onClick={() => setC({ ...c, past: c.past.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          {c.past.length < 24 && <button type="button" className={small} onClick={() => setC({ ...c, past: [...c.past, { id: "", title: "", org: "", date: "" }] })}>Add a past workshop</button>}
          {status && <p className="text-sm text-fg-soft" role="status">{status}</p>}
          <button type="button" className={button} onClick={() => void save()}>Save workshops page</button>
        </div>
      </details>
    </section>
  );
}

/** Open dates hosts can pick on the request form; a booked date drops off the form. */
export function OpenDatesAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [dates, setDates] = useState<OpenDate[]>([]);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { void read<{ items: OpenDate[] }>("wdates").then((d) => d && setDates(d.items)); }, [read]);
  useEffect(load, [load]);
  const set = (i: number, patch: Partial<OpenDate>) => setDates(dates.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  async function save() {
    const r = await send("wdates-save", { dates });
    setMsg(r.ok ? "Saved." : r.error ?? "That didn't work.");
    if (r.ok) load();
  }
  const today = new Date().toISOString().slice(0, 10);
  const open = dates.filter((d) => !d.booked && d.date >= today).length;
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Open workshop dates ({open} open)</summary>
        <div className="mt-3 space-y-2 text-sm">
          {dates.map((d, i) => (
            <div key={d.id || i} className="flex flex-wrap items-center gap-2">
              <input type="date" aria-label="Date" value={d.date} disabled={!!d.booked} onChange={(e) => set(i, { date: e.target.value })} className="rounded-lg border border-line bg-canvas px-2 py-1" />
              <input aria-label="Time of day" value={d.slot} maxLength={40} placeholder="morning" disabled={!!d.booked} onChange={(e) => set(i, { slot: e.target.value })} className="rounded-lg border border-line bg-canvas px-2 py-1" />
              {d.booked ? <span className="text-fg-faint">Booked</span>
                : <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setDates(dates.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
          <div className="flex gap-3">
            <button type="button" className={small} onClick={() => setDates([...dates, { id: "", date: today, slot: "morning" }])}>Add a date</button>
            <button type="button" className={button} onClick={() => void save()}>Save dates</button>
          </div>
          {msg && <p role="status">{msg}</p>}
        </div>
      </details>
    </section>
  );
}

const AUD_TITLES = { churches: "Churches (/for/churches)", nonprofits: "Non-profits (/for/nonprofits)", teams: "Teams and offices (/for/teams)" } as const;

/** Audience page intros, the partner badge, CSV exports; also sends any timed emails that are due. */
export function OutreachAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [aud, setAud] = useState<Record<keyof typeof AUD_TITLES, string>>({ churches: "", nonprofits: "", teams: "" });
  const [msg, setMsg] = useState("");
  useEffect(() => {
    void read<typeof aud>("audiences").then((d) => d && setAud(d));
    // The daily cron does this too; opening /admin catches anything due since.
    void fetch(`${API}?action=workshop-tick`).catch(() => {});
  }, [read]);
  async function saveAud() {
    const r = await send("audiences-save", aud);
    setMsg(r.ok ? "Saved." : r.error ?? "That didn't work.");
  }
  async function download(what: string) {
    const r = await fetch(`${API}?action=export&what=${what}`, { headers: { authorization: `Bearer ${secret}` } });
    if (!r.ok) { setMsg("That export didn't work."); return; }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `light-dunes-${what}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const origin = window.location.origin;
  const snippet = `<a href="${origin}/courses?ref=MEMBERCODE"><img src="${origin}/api/community?action=badge" alt="Free courses from Light Dunes" width="260" height="64"></a>`;
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Audience pages, badge and exports</summary>
        <div className="mt-3 space-y-5 text-sm">
          <div className="space-y-2">
            {(Object.keys(AUD_TITLES) as (keyof typeof AUD_TITLES)[]).map((k) => (
              <label key={k} className="block font-semibold text-fg">{AUD_TITLES[k]}
                <textarea rows={2} maxLength={600} value={aud[k]} onChange={(e) => setAud({ ...aud, [k]: e.target.value })} className={field} />
              </label>
            ))}
            <button type="button" className={button} onClick={() => void saveAud()}>Save intros</button>
          </div>
          <div className="space-y-2">
            <p className="font-semibold text-fg">Badge for partner sites</p>
            <img src={`${API}?action=badge`} alt="Free courses from Light Dunes" width={260} height={64} />
            <label className="block text-fg-soft">Partners paste this into their site. Replace MEMBERCODE with a member's code to credit them when a request is booked.
              <textarea readOnly rows={3} value={snippet} onFocus={(e) => e.target.select()} className={`${field} font-mono text-xs`} />
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <span className="font-semibold text-fg">Download CSV:</span>
            <button type="button" className={small} onClick={() => void download("requests")}>Workshop requests</button>
            <button type="button" className={small} onClick={() => void download("attendees")}>Workshop attendees</button>
            <button type="button" className={small} onClick={() => void download("completions")}>Course completions</button>
          </div>
          {msg && <p role="status">{msg}</p>}
        </div>
      </details>
    </section>
  );
}
