import { useEffect, useState, type FormEvent } from "react";
import { Check, Gift, Lock, Share2, Star } from "lucide-react";
import qrcode from "qrcode-generator";
import { get, post } from "./api";
import { applyLang, lang, setLang, t } from "./i18n";

// Public course pages (api/_courses.ts, api/_teams.ts). Signed-out visitors see the catalogue and
// each course's first lesson; the free emailed sign-in opens the rest and returns here.

type Card = { slug: string; title: string; summary: string; audience: string; level: string; minutes: number; lessons: number; titleAr?: string; summaryAr?: string };
type Quiz = { q: string; options: string[] };
type Lesson = { id: string; title: string; locked?: boolean; body?: string; bodyAr?: string; video?: string; worksheet?: string; quiz?: Quiz[] };
type Course = Omit<Card, "lessons"> & { lessons: Lesson[]; signedIn: boolean; done: string[]; cert: string | null };
type Team = {
  id: string; name: string; slug: string; course: string; size: number; leader: boolean; code?: string;
  members?: { name: string; done: number; total: number; finished: boolean }[];
  invites?: { email: string; joined: boolean; nudged: boolean }[];
  cert?: string | null;
};
/** The Arabic title and summary when Arabic is on and the owner wrote them. */
const ttl = (c: { title: string; titleAr?: string }) => (lang === "ar" && c.titleAr) || c.title;
const sum = (c: { summary: string; summaryAr?: string }) => (lang === "ar" && c.summaryAr) || c.summary;

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60";
export const AUDIENCE: Record<string, string> = { everyone: "Everyone", churches: "Churches", nonprofits: "Non-profits", teams: "Teams and offices" };
const LEVEL: Record<string, string> = { beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced" };
const TEAM_KEY = "ld-team-invite";
/** A member's referral code from ?ref=, sent with a workshop request (api/_bookings.ts credits it). */
export const REF_KEY = "ld-ref";
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** The public pages' header: courses, workshops, and the way into the community. */
export function Frame({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyLang();
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (ref && /^[a-f0-9]{8}$/.test(ref)) try { localStorage.setItem(REF_KEY, ref); } catch { /* private mode */ }
  }, []);
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line print:hidden">
        <nav className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm" aria-label={t("Site")}>
          <a href="/courses" className="font-display text-lg font-semibold text-fg">Light Dunes</a>
          <a href="/courses" className="text-fg-soft hover:text-fg">{t("Free courses")}</a>
          <a href="/workshops" className="text-fg-soft hover:text-fg">{t("Workshops")}</a>
          <span className="ms-auto flex items-center gap-4">
            <button type="button" onClick={() => setLang(lang === "ar" ? "en" : "ar")} className="text-fg-soft hover:text-fg" lang={lang === "ar" ? "en" : "ar"}>
              {lang === "ar" ? "English" : "العربية"}
            </button>
            <a href="/workspace" className="font-semibold text-accent hover:underline">{t("Community")}</a>
          </span>
        </nav>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-10">{children}</main>
    </div>
  );
}

const meta = (c: { audience: string; level: string; minutes: number }) =>
  [t(AUDIENCE[c.audience] ?? ""), t(LEVEL[c.level] ?? ""), c.minutes ? `${c.minutes} ${t("min")}` : ""].filter(Boolean).join(" · ");

function CourseCards({ items }: { items: Card[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {items.map((c) => (
        <li key={c.slug}>
          <a href={`/courses/${c.slug}`} className="block h-full space-y-2 rounded-card border border-line bg-panel p-5 hover:border-accent">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{meta(c)}</p>
            <h2 className="font-display text-xl font-semibold text-fg">{ttl(c)}</h2>
            {sum(c) && <p className="text-[15px] text-fg-soft">{sum(c)}</p>}
            <p className="text-sm text-fg-faint">{c.lessons === 1 ? t("1 lesson") : `${c.lessons} ${t("lessons")}`} · {t("Free")}</p>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** /courses: every published course. */
export function CoursesPage() {
  const [items, setItems] = useState<Card[] | null>(null);
  useEffect(() => { get<{ items: Card[] }>("courses").then((d) => setItems(d.items), () => setItems([])); }, []);
  return (
    <Frame>
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t("Free courses")}</h1>
          <p className="max-w-prose text-[15px] text-muted">{t("Short, practical courses for churches, non-profits and teams. Try one free, then")} <a href="/workshops" className="font-semibold text-accent hover:underline">{t("bring a full workshop to your team")}</a>.</p>
          <p><a href="/paths" className="text-sm font-semibold text-accent hover:underline">{t("Learning paths: a few courses in order, with a certificate at the end")}</a></p>
        </div>
        {items === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>
          : items.length === 0 ? <p className="text-[15px] text-muted">{t("New courses are on the way. Check back soon.")}</p>
          : <CourseCards items={items} />}
      </div>
    </Frame>
  );
}

export const AUDIENCE_PAGES = { churches: "Free courses for churches", nonprofits: "Free courses for non-profits", teams: "Free courses for teams and offices" } as const;

/** /for/churches, /for/nonprofits, /for/teams: the owner's intro, matching courses, and the workshop ask. */
export function AudiencePage({ aud }: { aud: keyof typeof AUDIENCE_PAGES }) {
  const [intro, setIntro] = useState("");
  const [items, setItems] = useState<Card[] | null>(null);
  useEffect(() => {
    get<Record<string, string>>("audiences").then((d) => setIntro(d[aud] ?? ""), () => {});
    get<{ items: Card[] }>("courses").then((d) => setItems(d.items.filter((c) => c.audience === aud || c.audience === "everyone")), () => setItems([]));
  }, [aud]);
  return (
    <Frame>
      <div className="space-y-8">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t(AUDIENCE_PAGES[aud])}</h1>
          <p className="max-w-prose whitespace-pre-line text-[15px] text-muted">{intro || t("Start with a free course. When you're ready, we'll bring a hands-on workshop to you, in person across the UAE or online.")}</p>
        </header>
        <section className="space-y-3" aria-labelledby="for-courses">
          <h2 id="for-courses" className="font-display text-2xl font-semibold text-fg">{t("Courses for you")}</h2>
          {items === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>
            : items.length === 0 ? <p className="text-[15px] text-muted">{t("New courses are on the way. Check back soon.")}</p>
            : <CourseCards items={items} />}
        </section>
        <aside className="space-y-2 rounded-card border border-accent bg-panel p-5">
          <h2 className="font-display text-lg font-semibold text-fg">{t("Bring a workshop to your team")}</h2>
          <a href={`/workshops?type=${aud === "churches" ? "church" : aud === "nonprofits" ? "nonprofit" : "business"}#request`} className={`inline-block ${button}`}>{t("Request a workshop")}</a>
        </aside>
      </div>
    </Frame>
  );
}

/** The free emailed sign-in, returning to this page. */
export function InlineSignIn({ next, title, note = "The course is free. Sign in with your email to open every lesson and keep your progress. No password.", sent = "Check your inbox for a link. It brings you straight back to the course." }: { next: string; title: string; note?: string; sent?: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    setError("");
    try { await post("signin", { name, email, next }); setState("sent"); } catch (err) { setState("idle"); setError(errText(err)); }
  }
  if (state === "sent") return <p className="rounded-card border border-line bg-panel p-5 text-[15px] text-fg" role="status">{sent}</p>;
  return (
    <form onSubmit={submit} className="space-y-3 rounded-card border border-line bg-panel p-5">
      <h3 className="font-display text-lg font-semibold text-fg">{title}</h3>
      <p className="text-[15px] text-muted">{note}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold text-fg">First name<input autoComplete="given-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={field} /></label>
        <label className="text-sm font-semibold text-fg">Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} /></label>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" className={button} disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Email me a link"}</button>
    </form>
  );
}

function QuizForm({ quiz, onPass, slug, lesson }: { quiz: Quiz[]; onPass: (done: string[], cert: string | null) => void; slug: string; lesson: string }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => quiz.map(() => null));
  const [correct, setCorrect] = useState<boolean[] | null>(null);
  const [why, setWhy] = useState<(string | null)[]>([]);
  const [busy, setBusy] = useState(false);
  async function check(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await post<{ passed: boolean; correct?: boolean[]; why?: (string | null)[]; done: string[]; cert: string | null }>("lesson-done", { slug, lesson, answers });
      setCorrect(r.correct ?? quiz.map(() => true));
      setWhy(r.why ?? []);
      if (r.passed) onPass(r.done, r.cert);
    } catch { /* the button stays for another try */ } finally { setBusy(false); }
  }
  return (
    <form onSubmit={check} className="space-y-4 rounded-card border border-line bg-panel p-5">
      <h3 className="font-display text-lg font-semibold text-fg">Quick check</h3>
      {quiz.map((q, i) => (
        <fieldset key={i} className="space-y-1.5">
          <legend className="text-[15px] font-semibold text-fg">{q.q}</legend>
          {q.options.map((o, j) => (
            <label key={j} className="flex items-center gap-2 text-[15px] text-fg-soft">
              <input type="radio" name={`q${i}`} checked={answers[i] === j} onChange={() => { setAnswers(answers.map((a, k) => (k === i ? j : a))); setCorrect(null); }} /> {o}
            </label>
          ))}
          {correct && <p className={`text-sm font-semibold ${correct[i] ? "text-emerald-600" : "text-red-600"}`} role="status">{correct[i] ? "Right" : "Not quite. Try again."}</p>}
          {correct && !correct[i] && why[i] && <p className="text-sm text-fg-soft">{why[i]}</p>}
        </fieldset>
      ))}
      <button type="submit" className={button} disabled={busy || answers.includes(null)}>{busy ? "Checking…" : "Check my answers"}</button>
    </form>
  );
}

function Questions({ slug, lesson, signedIn }: { slug: string; lesson: string; signedIn: boolean }) {
  const [items, setItems] = useState<{ id: string; name: string; text: string; answer: string }[]>([]);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => { get<{ questions: typeof items }>("questions", { lesson: `${slug}/${lesson}` }).then((d) => setItems(d.questions), () => setItems([])); }, [slug, lesson]);
  async function ask(e: FormEvent) {
    e.preventDefault();
    try { await post("ask", { lesson: `${slug}/${lesson}`, text }); setText(""); setStatus("Thanks. You'll get a notification and an email when it's answered."); } catch (err) { setStatus(errText(err)); }
  }
  return (
    <section className="space-y-3" aria-labelledby="qa">
      <h3 id="qa" className="font-display text-lg font-semibold text-fg">Questions</h3>
      {items.length === 0 && <p className="text-sm text-fg-faint">No questions on this lesson yet.</p>}
      <ul className="space-y-3">
        {items.map((q) => (
          <li key={q.id} className="rounded-card border border-line bg-panel p-4 text-[15px]">
            <p className="font-semibold text-fg">{q.text} <span className="text-sm font-normal text-fg-faint">· {q.name}</span></p>
            <p className="mt-1 whitespace-pre-line text-fg-soft">{q.answer}</p>
          </li>
        ))}
      </ul>
      {signedIn && (
        <form onSubmit={ask} className="space-y-2">
          <label htmlFor="ask" className="text-sm font-semibold text-fg">Ask about this lesson</label>
          <textarea id="ask" rows={3} maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} className={field} />
          {status && <p className="text-sm text-fg-soft" role="status">{status}</p>}
          <button type="submit" className={button} disabled={text.trim().length < 10}>Send question</button>
        </form>
      )}
    </section>
  );
}

/** Join an invite (kept from ?team= until signed in), lead a team, and see each member's progress. */
function TeamPanel({ slug, title }: { slug: string; title: string }) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  async function load() {
    const { items } = await get<{ items: Team[] }>("teams");
    const mine = items.filter((x) => x.slug === slug);
    setTeams(await Promise.all(mine.map((x) => (x.leader ? get<Team>("team", { id: x.id }) : Promise.resolve(x)))));
  }
  useEffect(() => {
    const code = localStorage.getItem(TEAM_KEY);
    localStorage.removeItem(TEAM_KEY);
    const join = code ? post("team-join", { code }).then(() => setMsg("You joined the team."), (e) => setMsg(errText(e))) : Promise.resolve();
    void join.then(load).catch(() => {});
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps
  async function create(e: FormEvent) {
    e.preventDefault();
    try { await post("team-create", { slug, name }); setName(""); await load(); } catch (err) { setMsg(errText(err)); }
  }
  const invite = (code: string) => `${window.location.origin}/courses/${slug}?team=${code}`;
  const [emails, setEmails] = useState<Record<string, string>>({});
  async function sendInvites(id: string) {
    try {
      const r = await post<{ sent: number }>("team-invite", { id, emails: emails[id] ?? "" });
      setMsg(r.sent ? `Invites sent to ${r.sent} ${r.sent === 1 ? "person" : "people"}.` : "No new addresses to invite.");
      setEmails({ ...emails, [id]: "" });
      await load();
    } catch (err) { setMsg(errText(err)); }
  }
  return (
    <section className="space-y-3 rounded-card border border-line bg-panel p-5" aria-labelledby="team">
      <h3 id="team" className="font-display text-lg font-semibold text-fg">Take this course as a team</h3>
      <p className="text-sm text-fg-soft">Start a team, send the invite link to your staff or volunteers, and follow how far each person got.</p>
      {msg && <p className="text-sm text-fg-soft" role="status">{msg}</p>}
      {teams.map((x) => (
        <div key={x.id} className="space-y-2 border-t border-line pt-3">
          <p className="text-[15px] font-semibold text-fg">{x.name} <span className="font-normal text-fg-faint">· {x.size} {x.size === 1 ? "person" : "people"}{x.leader ? " · you lead it" : ""}</span></p>
          {x.cert && <p className="text-sm"><a href={`/certificate/${x.cert}`} className="font-semibold text-accent hover:underline">Everyone finished: see the team certificate</a></p>}
          {x.leader && <p className="text-sm"><a href={`/api/community?action=team-csv&id=${x.id}`} download className="font-semibold text-accent hover:underline">Download progress (CSV)</a></p>}
          {x.code && (
            <>
              <label className="block text-sm text-fg-soft">Invite link<input readOnly value={invite(x.code)} onFocus={(e) => e.target.select()} className={field} /></label>
              <label className="block text-sm text-fg-soft">Or paste email addresses and we'll send the link (one reminder after a week if they haven't joined)
                <textarea rows={2} dir="ltr" placeholder="ruth@example.org, sam@example.org" value={emails[x.id] ?? ""} onChange={(e) => setEmails({ ...emails, [x.id]: e.target.value })} className={field} /></label>
              <button type="button" className="text-sm font-semibold text-accent hover:underline" onClick={() => void sendInvites(x.id)}>Send invites</button>
              {x.invites && x.invites.length > 0 && (
                <p className="text-sm text-fg-faint">Invited: {x.invites.map((v) => `${v.email}${v.joined ? " (joined)" : v.nudged ? " (reminded)" : ""}`).join(", ")}</p>
              )}
              <ul className="space-y-1 text-sm">
                {x.members?.map((m, i) => (
                  <li key={i} className="flex items-center gap-3">
                    <span className="w-40 truncate text-fg">{m.name}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-line"><span className="block h-full bg-accent" style={{ width: `${m.total ? (m.done / m.total) * 100 : 0}%` }} /></span>
                    <span className="w-16 text-right text-fg-faint">{m.finished ? "Finished" : `${m.done}/${m.total}`}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ))}
      {teams.some((x) => x.leader) && <p className="text-sm"><a href="/teams/dashboard" className="font-semibold text-accent hover:underline">Open the team dashboard</a> to see every team you lead in one place.</p>}
      <form onSubmit={create} className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <label className="min-w-0 flex-1 text-sm text-fg-soft">Start a team for "{title}"<input maxLength={80} placeholder="e.g. Office admin team" value={name} onChange={(e) => setName(e.target.value)} className={field} /></label>
        <button type="submit" className={button} disabled={name.trim().length < 2}>Create team</button>
      </form>
    </section>
  );
}

async function shareLink(title: string) {
  const url = window.location.href.split("?")[0];
  if (navigator.share) await navigator.share({ title, url }).catch(() => {});
  else await navigator.clipboard.writeText(url).catch(() => {});
}

/** /courses/<slug>[/<lesson>] */
export function CoursePage({ slug, lessonId }: { slug: string; lessonId?: string }) {
  const [course, setCourse] = useState<Course | null | "missing">(null);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("team");
    if (code && /^[a-f0-9]{6,20}$/.test(code)) localStorage.setItem(TEAM_KEY, code);
    get<Course>("course", { slug }).then(setCourse, () => setCourse("missing"));
  }, [slug]);
  useEffect(() => { if (course && course !== "missing") document.title = `${course.title} · Light Dunes`; }, [course]);
  if (course === null) return <Frame><p className="text-sm text-fg-faint" role="status">Loading…</p></Frame>;
  if (course === "missing") return <Frame><p className="text-[15px] text-muted">This course isn't available. <a href="/courses" className="font-semibold text-accent hover:underline">See all free courses</a>.</p></Frame>;
  const c = course;
  const i = Math.max(0, c.lessons.findIndex((l) => l.id === lessonId));
  const lesson = c.lessons[i];
  const isDone = c.done.includes(lesson.id);
  const pct = Math.round((c.lessons.filter((l) => c.done.includes(l.id)).length / c.lessons.length) * 100);
  const path = (l: Lesson) => `/courses/${c.slug}/${l.id}`;
  async function markDone() {
    const r = await post<{ done: string[]; cert: string | null }>("lesson-done", { slug: c.slug, lesson: lesson.id });
    setCourse({ ...c, done: r.done, cert: r.cert });
  }
  const passed = (done: string[], cert: string | null) => setCourse({ ...c, done, cert });
  return (
    <Frame>
      <div className="space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{meta(c)} · Free</p>
          <h1 className="font-display text-3xl font-semibold text-fg">{ttl(c)}</h1>
          {sum(c) && <p className="max-w-prose text-[15px] text-muted">{sum(c)}</p>}
          <div className="flex flex-wrap items-center gap-4">
            {c.signedIn && (
              <div className="flex items-center gap-2 text-sm text-fg-soft">
                <span className="h-2 w-40 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Course progress">
                  <span className="block h-full bg-accent" style={{ width: `${pct}%` }} />
                </span>
                {pct}%
              </div>
            )}
            <button type="button" onClick={() => void shareLink(c.title)} className="inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline"><Share2 size={15} aria-hidden /> Share</button>
          </div>
          {c.cert && <p className="rounded-card border border-accent bg-panel p-3 text-[15px] text-fg">You finished this course. <a href={`/certificate/${c.cert}`} className="font-semibold text-accent hover:underline">View your certificate</a></p>}
        </header>

        <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
          <nav aria-label="Lessons">
            <ol className="space-y-1">
              {c.lessons.map((l, n) => (
                <li key={l.id}>
                  <a href={path(l)} aria-current={n === i ? "page" : undefined}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${n === i ? "bg-panel font-semibold text-fg" : "text-fg-soft hover:text-fg"}`}>
                    {c.done.includes(l.id) ? <Check size={15} className="text-emerald-600" aria-label="Done" /> : l.locked ? <Lock size={14} className="text-fg-faint" aria-label="Sign in to open" /> : <span className="w-[15px] text-center text-fg-faint">{n + 1}</span>}
                    <span className="truncate">{l.title}</span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <article className="min-w-0 space-y-5">
            <h2 className="font-display text-2xl font-semibold text-fg">{i + 1}. {lesson.title}</h2>
            {lesson.locked ? (
              <InlineSignIn next={path(lesson)} title="Sign in to keep going" />
            ) : (
              <>
                {lesson.video && (
                  <div className="aspect-video overflow-hidden rounded-card border border-line bg-black">
                    <iframe src={lesson.video} title={`Video: ${lesson.title}`} className="h-full w-full" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
                  </div>
                )}
                {lang === "ar" && lesson.bodyAr
                  ? <div dir="rtl" lang="ar" className="whitespace-pre-line text-[16px] leading-relaxed text-fg-soft">{lesson.bodyAr}</div>
                  : lesson.body && <div className="whitespace-pre-line text-[16px] leading-relaxed text-fg-soft">{lesson.body}</div>}
                {lesson.worksheet && <p><a href={lesson.worksheet} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent hover:underline">Download the worksheet</a></p>}
                {!c.signedIn ? (
                  <InlineSignIn next={c.lessons[i + 1] ? path(c.lessons[i + 1]) : path(lesson)} title="Enjoying it? Keep going for free" />
                ) : isDone ? (
                  <p className="flex items-center gap-2 text-[15px] font-semibold text-emerald-600"><Check size={16} aria-hidden /> Lesson done</p>
                ) : lesson.quiz?.length ? (
                  <QuizForm quiz={lesson.quiz} slug={c.slug} lesson={lesson.id} onPass={passed} />
                ) : (
                  <button type="button" className={button} onClick={() => void markDone().catch(() => {})}>Mark lesson as done</button>
                )}
                <div className="flex justify-between gap-4 text-sm">
                  {i > 0 ? <a href={path(c.lessons[i - 1])} className="font-semibold text-accent hover:underline">← {c.lessons[i - 1].title}</a> : <span />}
                  {c.lessons[i + 1] && <a href={path(c.lessons[i + 1])} className="text-right font-semibold text-accent hover:underline">{c.lessons[i + 1].title} →</a>}
                </div>
                <Questions slug={c.slug} lesson={lesson.id} signedIn={c.signedIn} />
              </>
            )}

            <aside className="space-y-2 rounded-card border border-accent bg-panel p-5">
              <h3 className="font-display text-lg font-semibold text-fg">Bring this to your team</h3>
              <p className="text-[15px] text-fg-soft">This free course is a taste. We run full, hands-on workshops at churches, offices and non-profits across the UAE, in person or online.</p>
              <a href={`/workshops?course=${c.slug}#request`} className={`inline-block ${button}`}>Request a workshop</a>
            </aside>
            {c.signedIn && <TeamPanel slug={c.slug} title={c.title} />}
            <Reviews slug={c.slug} />
            {c.signedIn && <GiftForm slug={c.slug} />}
          </article>
        </div>
      </div>
    </Frame>
  );
}

type ReviewList = { items: { id: string; name: string; rating: number; text: string }[]; average: number | null; canReview: boolean };

/** What people who finished the course said (approved by the owner first), and the form for finishers. */
function Reviews({ slug }: { slug: string }) {
  const [d, setD] = useState<ReviewList | null>(null);
  const [f, setF] = useState({ rating: 5, text: "" });
  const [msg, setMsg] = useState("");
  const load = () => get<ReviewList>("reviews", { slug }).then(setD, () => {});
  useEffect(() => { void load(); }, [slug]);
  async function send(e: FormEvent) {
    e.preventDefault();
    try { await post("course-review", { slug, ...f }); setMsg("Thank you. Your review will show here once we've read it."); await load(); } catch (err) { setMsg(err instanceof Error ? err.message : "Something went wrong."); }
  }
  if (!d || (!d.items.length && !d.canReview && !msg)) return null;
  return (
    <section className="space-y-3 rounded-card border border-line bg-panel p-5" aria-labelledby="reviews">
      <h3 id="reviews" className="font-display text-lg font-semibold text-fg">
        What learners said{d.average !== null && <span className="ms-2 text-sm font-normal text-fg-faint">★ {d.average} from {d.items.length} {d.items.length === 1 ? "review" : "reviews"}</span>}
      </h3>
      <ul className="space-y-3">
        {d.items.map((r) => (
          <li key={r.id} className="space-y-1">
            <span className="inline-flex text-amber-500" aria-label={`${r.rating} out of 5`}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={14} aria-hidden className={n <= r.rating ? "fill-amber-500" : "opacity-30"} />)}</span>
            {r.text && <p className="text-[15px] text-fg">{r.text}</p>}
            <p className="text-sm text-fg-faint">{r.name}</p>
          </li>
        ))}
      </ul>
      {msg && <p className="text-sm text-fg-soft" role="status">{msg}</p>}
      {d.canReview && (
        <form onSubmit={send} className="space-y-2 border-t border-line pt-3">
          <fieldset>
            <legend className="text-sm font-semibold text-fg">You finished it. How would you rate it?</legend>
            <div className="mt-1 flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-pressed={f.rating === n} aria-label={`${n} out of 5`} onClick={() => setF({ ...f, rating: n })}>
                  <Star size={22} aria-hidden className={n <= f.rating ? "fill-amber-500 text-amber-500" : "text-fg-faint"} />
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm text-fg-soft">A few words (optional)<textarea rows={2} maxLength={500} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} className={field} /></label>
          <button type="submit" className={button}>Send review</button>
        </form>
      )}
    </section>
  );
}

/** Invite a friend to this course by email (the link carries the member's referral code). */
function GiftForm({ slug }: { slug: string }) {
  const [f, setF] = useState({ name: "", email: "" });
  const [msg, setMsg] = useState("");
  async function send(e: FormEvent) {
    e.preventDefault();
    try { await post("course-gift", { slug, ...f }); setMsg(`Sent. We've emailed ${f.email} a link to the course.`); setF({ name: "", email: "" }); } catch (err) { setMsg(err instanceof Error ? err.message : "Something went wrong."); }
  }
  return (
    <form onSubmit={send} className="space-y-2 rounded-card border border-line bg-panel p-5">
      <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-fg"><Gift size={18} aria-hidden className="text-accent" /> Share this course with a friend</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm text-fg-soft">Their name (optional)<input maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={field} /></label>
        <label className="text-sm text-fg-soft">Their email<input required type="email" dir="ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={field} /></label>
      </div>
      {msg && <p className="text-sm text-fg-soft" role="status">{msg}</p>}
      <button type="submit" className={button}>Send invite</button>
    </form>
  );
}

type Cert = { name: string; course: string; slug: string; kind?: string; at: number; revoked?: number; courseAr?: string };
const CERT_LINE: Record<string, string> = { path: "completed the learning path", team: "completed the course as a team:", session: "took part in the session" };
/** The certificate in Arabic (batch 6); kept here rather than in i18n because it reads as one block. */
const CERT_AR = {
  completion: "شهادة إتمام", participation: "شهادة مشاركة", certifies: "نشهد بأنّ",
  line: { path: "أتمّ مسار التعلّم", team: "أتمّ الدورة كفريق", session: "شارك في الجلسة", course: "أتمّ الدورة", workshop: "شارك في الورشة" } as Record<string, string>,
  check: "صادرة عن Light Dunes. امسح الرمز أو افتح عنوان هذه الصفحة للتحقق من صحتها.",
  print: "اطبع أو احفظ بصيغة PDF", back: "العودة إلى الدورة", revoked: "أُلغيت هذه الشهادة ولم تعد سارية.", missing: "لم نجد هذه الشهادة.",
};
const qrFor = (url: string) => {
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  return qr.createDataURL(4, 2);
};

/** /certificate/<id>: printable. */
/** LinkedIn's add-a-certification form, filled in (batch 7). */
const linkedIn = (cert: { course: string; at: number }, id: string) => {
  const d = new Date(cert.at);
  const q = new URLSearchParams({
    startTask: "CERTIFICATION_NAME", name: cert.course, organizationName: "Light Dunes", issueYear: String(d.getFullYear()), issueMonth: String(d.getMonth() + 1),
    certUrl: `${window.location.origin}/certificate/${id}`, certId: id,
  });
  return `https://www.linkedin.com/profile/add?${q}`;
};

export function CertificatePage({ id }: { id: string }) {
  const [cert, setCert] = useState<Cert | null | "missing">(null);
  useEffect(() => { get<Cert>("certificate", { id }).then(setCert, () => setCert("missing")); }, [id]);
  if (cert === null) return <Frame><p className="text-sm text-fg-faint" role="status">Loading…</p></Frame>;
  const ar = lang === "ar";
  if (cert === "missing") return <Frame><p className="text-[15px] text-muted">{ar ? CERT_AR.missing : "We couldn't find that certificate."}</p></Frame>;
  const full = cert.slug || cert.kind === "path";
  const line = ar
    ? CERT_AR.line[cert.kind ?? ""] ?? CERT_AR.line[cert.slug ? "course" : "workshop"]
    : CERT_LINE[cert.kind ?? ""] ?? (cert.slug ? "completed the course" : "took part in the workshop");
  const date = new Date(cert.at).toLocaleDateString(ar ? "ar-AE" : undefined, { day: "numeric", month: "long", year: "numeric" });
  return (
    <main className="mx-auto max-w-3xl px-4 py-10" dir={ar ? "rtl" : "ltr"} lang={ar ? "ar" : "en"}>
      {cert.revoked && (
        <p className="mb-6 rounded-card border border-red-300 bg-red-50 px-4 py-3 text-center text-[15px] font-semibold text-red-800" role="alert">
          {ar ? CERT_AR.revoked : `This certificate was revoked on ${new Date(cert.revoked).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. It is no longer valid.`}
        </p>
      )}
      <div className={`space-y-6 rounded-card border-4 border-double border-accent bg-panel px-8 py-14 text-center ${cert.revoked ? "opacity-40" : ""}`}>
        <p className={`text-sm font-semibold text-accent ${ar ? "" : "uppercase tracking-[0.3em]"}`}>{ar ? (full ? CERT_AR.completion : CERT_AR.participation) : full ? "Certificate of completion" : "Certificate of participation"}</p>
        <p className="text-[15px] text-fg-soft">{ar ? CERT_AR.certifies : "This certifies that"}</p>
        <p className="font-display text-4xl font-semibold text-fg" dir="auto">{cert.name}</p>
        <p className="text-[15px] text-fg-soft">{line}</p>
        <p className="font-display text-2xl font-semibold text-fg" dir="auto">{(ar && cert.courseAr) || cert.course}</p>
        <p className="text-sm text-fg-faint">{date} · Light Dunes</p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <img src={qrFor(window.location.href.split(/[?#]/)[0])} alt="QR code linking to this certificate's check page" className="h-20 w-20 [image-rendering:pixelated]" />
          <p className="max-w-56 text-start text-xs text-fg-faint">{ar ? CERT_AR.check : "Issued by Light Dunes. Scan the code or open this page's address to check it's genuine."}</p>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-4 print:hidden">
        <button type="button" className={button} onClick={() => window.print()}>{ar ? CERT_AR.print : "Print or save as PDF"}</button>
        {!cert.revoked && <a href={linkedIn(cert, id)} target="_blank" rel="noopener noreferrer" className="self-center text-sm font-semibold text-accent hover:underline" lang="en">Add to LinkedIn</a>}
        {cert.slug && <a href={`/courses/${cert.slug}`} className="self-center text-sm font-semibold text-accent hover:underline">{ar ? CERT_AR.back : "Back to the course"}</a>}
        <button type="button" onClick={() => setLang(ar ? "en" : "ar")} className="self-center text-sm text-fg-soft hover:text-fg" lang={ar ? "en" : "ar"}>{ar ? "English" : "العربية"}</button>
      </div>
    </main>
  );
}

/** Home (workspace): courses in progress. */
export function MyCoursesCard() {
  const [items, setItems] = useState<{ slug: string; title: string; done: number; total: number; next: string | null; cert: string | null }[]>([]);
  useEffect(() => { get<{ items: typeof items }>("my-courses").then((d) => setItems(d.items), () => {}); }, []);
  if (!items.length) return null;
  return (
    <section className="space-y-2 rounded-card border border-line bg-panel p-4" aria-labelledby="my-courses">
      <h2 id="my-courses" className="font-display text-lg font-semibold text-fg">Your courses</h2>
      <ul className="space-y-2">
        {items.map((c) => (
          <li key={c.slug} className="flex items-center gap-3 text-[15px]">
            <a href={c.next ? `/courses/${c.slug}/${c.next}` : `/courses/${c.slug}`} className="min-w-0 flex-1 truncate font-semibold text-fg hover:underline">{c.title}</a>
            <span className="h-2 w-24 overflow-hidden rounded-full bg-line"><span className="block h-full bg-accent" style={{ width: `${(c.done / c.total) * 100}%` }} /></span>
            {c.cert ? <a href={`/certificate/${c.cert}`} className="text-sm font-semibold text-accent hover:underline">Certificate</a> : <span className="text-sm text-fg-faint">{c.done}/{c.total}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
