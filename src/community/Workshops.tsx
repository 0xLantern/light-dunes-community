import { useEffect, useState, type FormEvent } from "react";
import { Star } from "lucide-react";
import { get, post } from "./api";
import { Frame, REF_KEY } from "./Courses";
import { applyLang, lang, t } from "./i18n";

// Public workshop pages (api/_workshops.ts): what a workshop is, past ones, what hosts said,
// the request form, and the one-time testimonial form for hosts.

type Page = {
  intro: string;
  formats: { name: string; length: string; detail: string }[];
  past: { id: string; title: string; org: string; date: string; photo: boolean }[];
  testimonials: { id: string; name: string; role: string; org: string; quote: string; rating: number }[];
  dates?: OpenDate[];
};
type OpenDate = { id: string; date: string; slot: string };

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60";
const ORG_TYPES = [["church", "Church"], ["nonprofit", "Non-profit"], ["business", "Business or office"], ["school", "School"], ["other", "Other"]];
const FORMATS = [["in-person", "In person"], ["online", "Online"], ["either", "Either"]];
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex text-amber-500" aria-label={`${n} out of 5`}>
      {Array.from({ length: 5 }, (_, i) => <Star key={i} size={14} aria-hidden className={i < n ? "fill-amber-500" : "opacity-30"} />)}
    </span>
  );
}

const dateText = (d: OpenDate) =>
  `${new Date(`${d.date}T12:00:00`).toLocaleDateString(lang === "ar" ? "ar-AE" : undefined, { weekday: "long", day: "numeric", month: "long" })} · ${d.slot}`;
const storedRef = () => { try { return localStorage.getItem(REF_KEY) ?? ""; } catch { return ""; } };

function RequestForm({ dates }: { dates: OpenDate[] }) {
  const [courses, setCourses] = useState<{ slug: string; title: string }[]>([]);
  const [f, setF] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    const type = q.get("type") ?? "";
    return {
      name: "", email: "", phone: "", org: "", orgType: ORG_TYPES.some(([v]) => v === type) ? type : "church", city: "", size: "", dates: "", dateId: q.get("date") ?? "", format: "either",
      course: q.get("course") ?? "", note: "", website: "", access: "", code: q.get("code") ?? "",
    };
  });
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  useEffect(() => { get<{ items: { slug: string; title: string }[] }>("courses").then((d) => setCourses(d.items), () => {}); }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    setError("");
    try { await post("workshop-request", { ...f, size: Number(f.size) || 0, ref: storedRef(), lang }); setState("sent"); } catch (err) { setState("idle"); setError(errText(err)); }
  }
  if (state === "sent") return <p className="rounded-card border border-accent bg-panel p-5 text-[15px] text-fg" role="status">{t("Thank you. We'll be in touch within a few days to plan it with you.")}</p>;
  const label = "text-sm font-semibold text-fg";
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-card border border-line bg-panel p-5 sm:grid-cols-2">
      <label className={label}>{t("Your name")}<input required autoComplete="name" maxLength={80} value={f.name} onChange={set("name")} className={field} /></label>
      <label className={label}>{t("Email")}<input required type="email" autoComplete="email" dir="ltr" value={f.email} onChange={set("email")} className={field} /></label>
      <label className={label}>{t("Organisation")}<input required autoComplete="organization" maxLength={120} value={f.org} onChange={set("org")} className={field} /></label>
      <label className={label}>{t("Type")}<select value={f.orgType} onChange={set("orgType")} className={field}>{ORG_TYPES.map(([v, x]) => <option key={v} value={v}>{t(x)}</option>)}</select></label>
      <label className={label}>{t("City")}<input maxLength={80} value={f.city} onChange={set("city")} className={field} /></label>
      <label className={label}>{t("Group size")}<input type="number" min={1} max={100000} value={f.size} onChange={set("size")} className={field} /></label>
      {dates.length > 0 && (
        <label className={`${label} sm:col-span-2`}>{t("Open dates")}<select value={f.dateId} onChange={set("dateId")} className={field}>
          <option value="">{t("None of these")}</option>
          {dates.map((d) => <option key={d.id} value={d.id}>{dateText(d)}</option>)}
        </select></label>
      )}
      <label className={label}>{t("Preferred dates")}<input maxLength={120} placeholder={t("e.g. any Saturday in March")} value={f.dates} onChange={set("dates")} className={field} /></label>
      <label className={label}>{t("Format")}<select value={f.format} onChange={set("format")} className={field}>{FORMATS.map(([v, x]) => <option key={v} value={v}>{t(x)}</option>)}</select></label>
      <label className={`${label} sm:col-span-2`}>{t("Course")}<select value={f.course} onChange={set("course")} className={field}>
        <option value="">{t("Not sure yet")}</option>
        {courses.map((c) => <option key={c.slug} value={c.slug}>{c.title}</option>)}
      </select></label>
      <label className={label}>{t("Phone (optional)")}<input type="tel" autoComplete="tel" dir="ltr" maxLength={30} value={f.phone} onChange={set("phone")} className={field} /></label>
      <label className={`${label} sm:col-span-2`}>{t("Anything we should know?")}<textarea rows={3} maxLength={1000} value={f.note} onChange={set("note")} className={field} /></label>
      <label className={`${label} sm:col-span-2`}>{t("Access needs for your group (optional)")}<input maxLength={500} placeholder={t("e.g. step-free entrance, captions, large print")} value={f.access} onChange={set("access")} className={field} /></label>
      <label className={label}>{t("Promo or sponsor code (optional)")}<input maxLength={20} dir="ltr" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} className={field} /></label>
      {/* Left empty by people; bots fill it. */}
      <label className="hidden" aria-hidden>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} /></label>
      {error && <p className="text-sm text-red-600 sm:col-span-2" role="alert">{error}</p>}
      <div className="sm:col-span-2"><button type="submit" className={button} disabled={state === "sending"}>{state === "sending" ? t("Sending…") : t("Request a workshop")}</button></div>
    </form>
  );
}

/** Shown when there are no open dates: one email when new dates are added. */
function WaitlistForm() {
  const [f, setF] = useState({ name: "", email: "", org: "", website: "" });
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    setError("");
    try { await post("waitlist-join", f); setState("sent"); } catch (err) { setState("idle"); setError(errText(err)); }
  }
  if (state === "sent") return <p className="text-[15px] text-fg" role="status">{t("Thank you. We'll email you when new dates open.")}</p>;
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-card border border-line bg-panel p-5 sm:grid-cols-3">
      <p className="text-[15px] text-muted sm:col-span-3">{t("No open dates right now. Leave your email and we'll tell you when new ones are added.")}</p>
      <label className="text-sm font-semibold text-fg">{t("Your name")}<input required maxLength={80} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={field} /></label>
      <label className="text-sm font-semibold text-fg">{t("Email")}<input required type="email" dir="ltr" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={field} /></label>
      <label className="text-sm font-semibold text-fg">{t("Organisation")}<input maxLength={120} value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} className={field} /></label>
      <label className="hidden" aria-hidden>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
      {error && <p className="text-sm text-red-600 sm:col-span-3" role="alert">{error}</p>}
      <div className="sm:col-span-3"><button type="submit" className={button} disabled={state === "sending"}>{state === "sending" ? t("Sending…") : t("Tell me about new dates")}</button></div>
    </form>
  );
}

type Session = { id: string; title: string; when: number; place: string; online: boolean; detail: string; seatsLeft: number };

function RsvpForm({ s, onDone }: { s: Session; onDone: () => void }) {
  const full = s.seatsLeft <= 0;
  const [f, setF] = useState({ name: "", email: "", website: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const r = await post<{ already?: boolean; waitlisted?: boolean; place?: number }>("psession-rsvp", { id: s.id, ...f, waitlist: full });
      setMsg(r.waitlisted ? `${t("You're on the waitlist. If a seat opens up, it's yours and we'll email you.")} ${t("Your place:")} ${r.place ?? 1}.`
        : r.already ? t("You already have a seat. Check your email for the details.") : t("Your seat is saved. We've emailed you the details."));
      onDone();
    } catch (err) { setMsg(errText(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
      <label className="min-w-40 flex-1 text-sm text-fg-soft">{t("Your name")}<input required maxLength={80} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={field} /></label>
      <label className="min-w-48 flex-1 text-sm text-fg-soft">{t("Email")}<input required type="email" dir="ltr" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={field} /></label>
      <label className="hidden" aria-hidden>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
      <button type="submit" className={button} disabled={busy}>{busy ? t("Sending…") : full ? t("Join the waitlist") : t("Save my seat")}</button>
      {msg && <p className="w-full text-sm text-fg-soft" role="status">{msg}</p>}
    </form>
  );
}

const box = "space-y-3 rounded-card border border-accent bg-panel p-5";
const doneBox = "rounded-card border border-accent bg-panel p-5 text-[15px] text-fg";
const goneBox = "rounded-card border border-line bg-panel p-5 text-[15px] text-muted";
const longDate = (ms: number) => new Date(ms).toLocaleString(lang === "ar" ? "ar-AE" : undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** /workshops/calendar?leave=: shows your place; the button takes you off the waitlist. */
function LeaveWaitlist({ token }: { token: string }) {
  const [s, setS] = useState<{ title: string; when: number; place: number } | null | "missing">(null);
  const [done, setDone] = useState(false);
  useEffect(() => { get<{ title: string; when: number; place: number }>("psession-leave", { t: token }).then(setS, () => setS("missing")); }, [token]);
  if (s === null) return <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>;
  if (s === "missing") return <p className={goneBox}>{t("You're no longer on this waitlist.")}</p>;
  if (done) return <p className={doneBox} role="status">{t("You've left the waitlist. Thank you for letting us know.")}</p>;
  return (
    <div className={box}>
      <p className="text-[15px] text-fg">{t("You're number")} {s.place} {t("on the waitlist for")} <strong>{s.title}</strong> ({longDate(s.when)}).</p>
      <button type="button" className={button} onClick={() => void post("psession-leave", { t: token }).then(() => setDone(true), () => setS("missing"))}>{t("Leave the waitlist")}</button>
    </div>
  );
}

/** /workshops/calendar?feedback=: one rating and a comment, once per emailed link. */
function SessionFeedback({ token }: { token: string }) {
  const [title, setTitle] = useState<string | null | false>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [msg, setMsg] = useState("");
  useEffect(() => { get<{ title: string }>("psession-feedback", { t: token }).then((d) => setTitle(d.title), () => setTitle(false)); }, [token]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!rating) { setMsg(t("Pick a rating from 1 to 5.")); return; }
    setState("busy");
    try { await post("psession-feedback", { t: token, rating, comment }); setState("done"); } catch (err) { setMsg(errText(err)); setState("idle"); }
  }
  if (title === null) return <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>;
  if (title === false) return <p className={goneBox}>{t("This link has been used or has expired.")}</p>;
  if (state === "done") return <p className={doneBox} role="status">{t("Thank you for your feedback.")}</p>;
  return (
    <form onSubmit={send} className={box}>
      <p className="text-[15px] text-fg">{t("How was")} <strong>{title}</strong>?</p>
      <div className="flex gap-1" role="radiogroup" aria-label={t("Rating")}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} / 5`} onClick={() => setRating(n)} className="p-1">
            <Star className={`h-7 w-7 ${n <= rating ? "fill-accent text-accent" : "text-fg-faint"}`} />
          </button>
        ))}
      </div>
      <label className="block text-sm text-fg-soft">{t("What would make it better? (optional)")}<textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className={field} /></label>
      <button type="submit" className={button} disabled={state === "busy"}>{t("Send")}</button>
      {msg && <p className="text-sm text-fg-soft" role="status">{msg}</p>}
    </form>
  );
}

/** /workshops/calendar?door=<id>&k=: people type the email they booked with to check in. */
function DoorCheckin({ id, k }: { id: string; k: string }) {
  const [s, setS] = useState<{ title: string; when: number } | null | false>(null);
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { get<{ title: string; when: number }>("psession-door", { id, k }).then(setS, () => setS(false)); }, [id, k]);
  async function checkin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const r = await post<{ name: string }>("psession-checkin", { id, k, email });
      setMsg(`${t("Welcome,")} ${r.name}! ${t("You're checked in.")}`);
      setEmail("");
    } catch (err) { setMsg(errText(err)); } finally { setBusy(false); }
  }
  if (s === null) return <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>;
  if (s === false) return <p className={goneBox}>{t("This check-in code doesn't work.")}</p>;
  return (
    <form onSubmit={checkin} className={box}>
      <p className="font-display text-xl font-semibold text-fg">{t("Check in:")} {s.title}</p>
      <label className="block text-sm text-fg-soft">{t("The email you booked with")}<input required type="email" dir="ltr" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} /></label>
      <button type="submit" className={button} disabled={busy}>{t("Check in")}</button>
      {msg && <p className="text-[15px] text-fg" role="status">{msg}</p>}
    </form>
  );
}

/** /workshops/calendar?cancel=: opening the link only shows the session; the button gives the seat away. */
function CancelSeat({ token }: { token: string }) {
  const [s, setS] = useState<{ title: string; when: number } | null | "missing">(null);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  useEffect(() => { get<{ title: string; when: number }>("psession-cancel", { t: token }).then(setS, () => setS("missing")); }, [token]);
  async function cancel() {
    setState("busy");
    try { await post("psession-cancel", { t: token }); setState("done"); } catch { setS("missing"); }
  }
  if (s === null) return <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>;
  if (s === "missing") return <p className="rounded-card border border-line bg-panel p-5 text-[15px] text-muted">{t("This link has been used or the session is over.")}</p>;
  if (state === "done") return <p className="rounded-card border border-accent bg-panel p-5 text-[15px] text-fg" role="status">{t("Your seat is free for someone else. Thank you for letting us know.")}</p>;
  return (
    <div className="space-y-3 rounded-card border border-accent bg-panel p-5">
      <p className="text-[15px] text-fg">{t("Give up your seat for")} <strong>{s.title}</strong> ({new Date(s.when).toLocaleString(lang === "ar" ? "ar-AE" : undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })})?</p>
      <button type="button" className={button} disabled={state === "busy"} onClick={() => void cancel()}>{t("Yes, give my seat away")}</button>
    </div>
  );
}

/** /workshops/calendar: public sessions anyone can join one by one. */
export function SessionsPage() {
  const q = new URLSearchParams(window.location.search);
  const cancelToken = q.get("cancel");
  const leave = q.get("leave"), feedback = q.get("feedback"), door = q.get("door"), doorKey = q.get("k");
  const [items, setItems] = useState<Session[] | null>(null);
  const load = () => get<{ items: Session[] }>("psessions").then((d) => setItems(d.items), () => setItems([]));
  useEffect(() => { void load(); }, []);
  const day = (ms: number) => new Date(ms).toLocaleString(lang === "ar" ? "ar-AE" : undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  return (
    <Frame>
      <div className="space-y-6">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t("Open sessions")}</h1>
          <p className="max-w-prose text-[15px] text-muted">{t("Sessions anyone can join on their own. Save a seat and we'll email you the details.")}</p>
          <p><a href="/workshops" className="text-sm font-semibold text-accent hover:underline">{t("Want one just for your team? Request a workshop")}</a></p>
        </header>
        {cancelToken && <CancelSeat token={cancelToken} />}
        {leave && <LeaveWaitlist token={leave} />}
        {feedback && <SessionFeedback token={feedback} />}
        {door && doorKey && <DoorCheckin id={door} k={doorKey} />}
        {items === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>
          : items.length === 0 ? <p className="text-[15px] text-muted">{t("No sessions are open right now. Check back soon.")}</p>
          : (
            <ul className="space-y-3">
              {items.map((s) => (
                <li key={s.id} className="space-y-2 rounded-card border border-line bg-panel p-5">
                  <p className="text-sm font-semibold text-accent">{day(s.when)}</p>
                  <h2 className="font-display text-xl font-semibold text-fg">{s.title}</h2>
                  <p className="text-sm text-fg-faint">{[s.place, s.online && t("Online link sent by email")].filter(Boolean).join(" · ")}</p>
                  {s.detail && <p className="whitespace-pre-line text-[15px] text-fg-soft">{s.detail}</p>}
                  <p className="text-sm font-semibold text-fg">{s.seatsLeft > 0 ? `${s.seatsLeft} ${t(s.seatsLeft === 1 ? "seat left" : "seats left")}` : t("Full. Join the waitlist and we'll email you if a seat opens.")}</p>
                  <RsvpForm s={s} onDone={() => void load()} />
                </li>
              ))}
            </ul>
          )}
      </div>
    </Frame>
  );
}

/** /workshops */
export function WorkshopsPage() {
  const [page, setPage] = useState<Page | null>(null);
  useEffect(() => { get<Page>("workshops-page").then(setPage, () => setPage({ intro: "", formats: [], past: [], testimonials: [] })); }, []);
  useEffect(() => { if (page && window.location.hash === "#request") document.getElementById("request")?.scrollIntoView(); }, [page]);
  return (
    <Frame>
      <div className="space-y-10">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t("Workshops for your team")}</h1>
          <p className="max-w-prose whitespace-pre-line text-[15px] text-muted">{(lang === "en" && page?.intro) || t("Hands-on workshops at your church, office or non-profit, in person across the UAE or online. Start with a free course to see how we teach.")}</p>
          <p className="flex flex-wrap gap-4"><a href="/courses" className="font-semibold text-accent hover:underline">{t("Try a free course first")}</a>
            <a href="/workshops/calendar" className="font-semibold text-accent hover:underline">{t("Or join an open session")}</a>
            <a href="/workshops/dates" className="font-semibold text-accent hover:underline">{t("See open dates")}</a>
            <a href="/reviews" className="font-semibold text-accent hover:underline">{t("Reviews")}</a></p>
        </header>

        {page && page.formats.length > 0 && (
          <section className="space-y-3" aria-labelledby="formats">
            <h2 id="formats" className="font-display text-2xl font-semibold text-fg">{t("Formats")}</h2>
            <ul className="grid gap-3 sm:grid-cols-3">
              {page.formats.map((x) => (
                <li key={x.name} className="space-y-1 rounded-card border border-line bg-panel p-4">
                  <p className="font-display text-lg font-semibold text-fg">{x.name}</p>
                  {x.length && <p className="text-sm font-semibold text-accent">{x.length}</p>}
                  {x.detail && <p className="text-[15px] text-fg-soft">{x.detail}</p>}
                </li>
              ))}
            </ul>
            <p className="text-sm text-fg-faint">{t("The free course is a taste. A workshop goes deeper, with hands-on practice on your own work and time for your team's questions.")}</p>
          </section>
        )}

        {page && page.testimonials.length > 0 && (
          <section className="space-y-3" aria-labelledby="said">
            <h2 id="said" className="font-display text-2xl font-semibold text-fg">{t("What hosts said")}</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {page.testimonials.map((x) => (
                <li key={x.id}>
                  <figure className="h-full space-y-2 rounded-card border border-line bg-panel p-4">
                    <Stars n={x.rating} />
                    <blockquote className="text-[15px] text-fg">“{x.quote}”</blockquote>
                    <figcaption className="text-sm text-fg-faint">{x.name}{x.role ? `, ${x.role}` : ""} · {x.org}</figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          </section>
        )}

        {page && page.past.length > 0 && (
          <section className="space-y-3" aria-labelledby="past">
            <h2 id="past" className="font-display text-2xl font-semibold text-fg">{t("Past workshops")}</h2>
            <ul className="grid gap-3 sm:grid-cols-3">
              {page.past.map((x) => (
                <li key={x.id} className="overflow-hidden rounded-card border border-line bg-panel">
                  {x.photo && <img src={`/api/community?action=workshop-photo&p=${x.id}`} alt={`${x.title} at ${x.org}`} loading="lazy" className="aspect-[4/3] w-full object-cover" />}
                  <div className="p-3">
                    <p className="font-semibold text-fg">{x.title}</p>
                    <p className="text-sm text-fg-faint">{[x.org, x.date && new Date(x.date).toLocaleDateString(undefined, { month: "long", year: "numeric" })].filter(Boolean).join(" · ")}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section id="request" className="space-y-3 scroll-mt-6" aria-labelledby="req">
          <h2 id="req" className="font-display text-2xl font-semibold text-fg">{t("Request a workshop")}</h2>
          <p className="text-[15px] text-muted">{t("Tell us a little about your team. There's no cost to ask.")}</p>
          {page && !page.dates?.length && <WaitlistForm />}
          <RequestForm dates={page?.dates ?? []} />
        </section>
      </div>
    </Frame>
  );
}

/** /workshops/thanks?t=: a host's one-time testimonial form. */
export function TestimonialPage() {
  const t = new URLSearchParams(window.location.search).get("t") ?? "";
  const [org, setOrg] = useState<string | null | "missing">(null);
  const [f, setF] = useState({ name: "", role: "", quote: "", rating: 5 });
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  useEffect(() => { get<{ org: string }>("testimonial-form", { t }).then((d) => setOrg(d.org), () => setOrg("missing")); }, [t]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    try { await post("testimonial-send", { t, ...f }); setState("sent"); } catch (err) { setState("idle"); setError(errText(err)); }
  }
  return (
    <Frame>
      <div className="mx-auto max-w-prose space-y-4">
        <h1 className="font-display text-3xl font-semibold text-fg">Thank you for hosting us</h1>
        {org === null ? <p className="text-sm text-fg-faint" role="status">Loading…</p>
          : org === "missing" ? <p className="text-[15px] text-muted">This link has been used or has expired.</p>
          : state === "sent" ? <p className="text-[15px] text-fg" role="status">Thank you. Your words help other teams decide.</p>
          : (
            <form onSubmit={submit} className="space-y-3 rounded-card border border-line bg-panel p-5">
              <p className="text-[15px] text-muted">How was the workshop at {org}? We'll show your words on our workshops page once we've read them.</p>
              <label className="block text-sm font-semibold text-fg">Your name<input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={field} /></label>
              <label className="block text-sm font-semibold text-fg">Your role (optional)<input maxLength={80} placeholder="e.g. Operations lead" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className={field} /></label>
              <fieldset>
                <legend className="text-sm font-semibold text-fg">Rating</legend>
                <div className="mt-1 flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" aria-pressed={f.rating === n} aria-label={`${n} out of 5`} onClick={() => setF({ ...f, rating: n })}>
                      <Star size={22} aria-hidden className={n <= f.rating ? "fill-amber-500 text-amber-500" : "text-fg-faint"} />
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="block text-sm font-semibold text-fg">A few words<textarea required rows={4} maxLength={600} value={f.quote} onChange={(e) => setF({ ...f, quote: e.target.value })} className={field} /></label>
              {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
              <button type="submit" className={button} disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send"}</button>
            </form>
          )}
      </div>
    </Frame>
  );
}

type Trainer = {
  name: string; bio: string; workshops: number; sessions: number; people: number; rating: number | null;
  testimonials: Page["testimonials"];
};

/** /trainer: who runs the workshops, what they've done, and what hosts said (api/_studio.ts). */
export function TrainerPage() {
  const [p, setP] = useState<Trainer | null>(null);
  useEffect(() => { get<Trainer>("trainer").then(setP, () => setP({ name: "", bio: "", workshops: 0, sessions: 0, people: 0, rating: null, testimonials: [] })); }, []);
  const stats = p ? [
    [p.workshops + p.sessions, t("workshops and sessions")], [p.people, t("people trained")], ...(p.rating !== null ? [[`${p.rating}/5`, t("average rating")]] : []),
  ] : [];
  return (
    <Frame>
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{t("Your trainer")}</p>
          <h1 className="font-display text-4xl font-semibold text-fg">{p?.name || "Light Dunes"}</h1>
          {p?.bio && <p className="max-w-prose whitespace-pre-line text-[15px] text-muted" dir="auto">{p.bio}</p>}
        </header>
        {p === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p> : (
          <dl className="grid gap-3 sm:grid-cols-3">
            {stats.map(([n, label]) => (
              <div key={String(label)} className="rounded-card border border-line bg-panel p-4">
                <dt className="text-sm text-fg-faint">{label}</dt>
                <dd className="font-display text-3xl font-semibold text-fg">{n}</dd>
              </div>
            ))}
          </dl>
        )}
        {p && p.testimonials.length > 0 && (
          <section className="space-y-3" aria-labelledby="said">
            <h2 id="said" className="font-display text-2xl font-semibold text-fg">{t("What hosts said")}</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {p.testimonials.map((x) => (
                <li key={x.id}>
                  <figure className="h-full space-y-2 rounded-card border border-line bg-panel p-4">
                    <Stars n={x.rating} />
                    <blockquote className="text-[15px] text-fg">“{x.quote}”</blockquote>
                    <figcaption className="text-sm text-fg-faint">{x.name}{x.role ? `, ${x.role}` : ""} · {x.org}</figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="flex flex-wrap gap-4 text-[15px]">
          <a href="/workshops#request" className={button}>{t("Ask about a workshop")}</a>
          <a href="/courses" className="self-center font-semibold text-accent hover:underline">{t("Try a free course")}</a>
        </p>
      </div>
    </Frame>
  );
}

/** /workshops/dates: the open dates by month; each links to the request form with that date chosen. */
export function OpenDatesPage() {
  const [dates, setDates] = useState<OpenDate[] | null>(null);
  useEffect(() => { get<Page>("workshops-page").then((p) => setDates(p.dates ?? []), () => setDates([])); }, []);
  const months = new Map<string, OpenDate[]>();
  for (const d of dates ?? []) months.set(d.date.slice(0, 7), [...(months.get(d.date.slice(0, 7)) ?? []), d]);
  const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString(lang === "ar" ? "ar-AE" : undefined, { month: "long", year: "numeric" });
  return (
    <Frame>
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t("Open workshop dates")}</h1>
          <p className="text-[15px] text-muted">{t("Pick a date to request a workshop for your team on that day.")}</p>
        </header>
        {dates === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>
          : !dates.length ? (
            <div className="space-y-3"><p className="text-[15px] text-muted">{t("No open dates right now. Leave your email and we'll tell you when new ones open.")}</p><WaitlistForm /></div>
          ) : [...months].map(([m, ds]) => (
            <section key={m} className="space-y-3" aria-labelledby={`m-${m}`}>
              <h2 id={`m-${m}`} className="font-display text-2xl font-semibold text-fg">{monthName(m)}</h2>
              <ul className="grid gap-3 sm:grid-cols-3">
                {ds.map((d) => (
                  <li key={d.id}>
                    <a href={`/workshops?date=${d.id}#request`} className="block h-full space-y-1 rounded-card border border-line bg-panel p-4 hover:border-accent">
                      <span className="block font-display text-lg font-semibold text-fg">{new Date(`${d.date}T12:00:00`).toLocaleDateString(lang === "ar" ? "ar-AE" : undefined, { weekday: "long", day: "numeric" })}</span>
                      <span className="block text-sm text-fg-soft">{d.slot}</span>
                      <span className="block text-sm font-semibold text-accent">{t("Request this date")}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </Frame>
  );
}

type Reviews = { count: number; average: number | null; spread: number[]; testimonials: Page["testimonials"] };

/** /reviews: ratings from workshop and session feedback, and the testimonials the owner picked. */
export function ReviewsPage() {
  const [r, setR] = useState<Reviews | null>(null);
  useEffect(() => { get<Reviews>("reviews-page").then(setR, () => setR({ count: 0, average: null, spread: [0, 0, 0, 0, 0], testimonials: [] })); }, []);
  const most = r ? Math.max(1, ...r.spread) : 1;
  return (
    <Frame>
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t("Reviews")}</h1>
          <p className="text-[15px] text-muted">{t("What people said after our workshops and sessions.")}</p>
        </header>
        {r === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p> : (
          <>
            {r.average !== null && (
              <section className="flex flex-wrap items-center gap-6 rounded-card border border-line bg-panel p-5" aria-label={t("Ratings")}>
                <div>
                  <p className="font-display text-5xl font-semibold text-fg">{r.average}</p>
                  <Stars n={Math.round(r.average)} />
                  <p className="text-sm text-fg-faint">{r.count} {t("ratings")}</p>
                </div>
                <ul className="min-w-48 flex-1 space-y-1">
                  {[5, 4, 3, 2, 1].map((n) => (
                    <li key={n} className="flex items-center gap-2 text-sm text-fg-soft">
                      <span className="w-3">{n}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-line"><span className="block h-full bg-accent" style={{ width: `${(r.spread[n - 1] / most) * 100}%` }} /></span>
                      <span className="w-8 text-end">{r.spread[n - 1]}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {r.testimonials.length > 0 && (
              <ul className="grid gap-3 sm:grid-cols-2">
                {r.testimonials.map((x) => (
                  <li key={x.id}>
                    <figure className="h-full space-y-2 rounded-card border border-line bg-panel p-4">
                      <Stars n={x.rating} />
                      <blockquote className="text-[15px] text-fg">“{x.quote}”</blockquote>
                      <figcaption className="text-sm text-fg-faint">{x.name}{x.role ? `, ${x.role}` : ""} · {x.org}</figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            )}
            {r.average === null && !r.testimonials.length && <p className="text-[15px] text-muted">{t("No reviews yet.")}</p>}
          </>
        )}
        <p><a href="/workshops#request" className={button}>{t("Ask about a workshop")}</a></p>
      </div>
    </Frame>
  );
}

/** /embed/dates: the open dates alone, for an iframe on a partner's site (vercel.json lets only /embed/* be framed). */
export function EmbedDates() {
  const [dates, setDates] = useState<OpenDate[] | null>(null);
  useEffect(() => {
    applyLang();
    get<Page>("workshops-page").then((p) => setDates(p.dates ?? []), () => setDates([]));
  }, []);
  return (
    <main className="space-y-2 bg-canvas p-3 text-fg">
      {dates === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>
        : !dates.length ? <p className="text-sm text-muted">{t("No open dates right now.")}</p>
        : (
          <ul className="space-y-2">
            {dates.map((d) => (
              <li key={d.id}>
                <a href={`${window.location.origin}/workshops?date=${d.id}#request`} target="_blank" rel="noopener"
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2 hover:border-accent">
                  <span><span className="font-semibold">{dateText(d)}</span></span>
                  <span className="text-sm font-semibold text-accent">{t("Request this date")}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
    </main>
  );
}
