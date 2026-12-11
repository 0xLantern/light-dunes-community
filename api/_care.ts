// Batch 7 around the day: the pre-workshop survey (no sign-in), the 30-day follow-up, the live quiz, the public
// reviews page, featuring testimonials, and the trainer's travel checklist.
// Spec: docs/superpowers/specs/2026-12-06-workshops-7-design.md
// Keys, under community:v1:
//   wsurv:<id>     list of JSON { name, level, hope, experience, at } from the pre-workshop survey
//                  (level and hope also go to wpre:<id>, emails to wpreby:<id>, access needs to wacc:<id>; see api/_bookings.ts)
//   wlq:<id>       JSON LiveQuiz for a booked workshop
//   wlqa:<id>:<run>:<n>:<option>  set of emails who picked that option;  wlqby:<id>:<run>:<n>  set of emails who answered
// Reads wreq:* (api/_workshops.ts), wattend / wwalk / wfb (api/_bookings.ts), psess / psfbl (api/_sessions.ts), testi:* / testis.
import { K, type Deps, type Member } from "./_community.js";
import { mailWrap, rtl } from "./_bookings.js";
import { readCourse } from "./_courses.js";
import { requests, saveRequest } from "./_hosting.js";
import type { WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null>; isOwner: (req: Request) => Promise<boolean> };
type Question = { q: string; options: string[]; answer: number };
/** step: -1 not started, 0..n-1 the question showing, n ended. run changes on every save, so old answers never count. */
type LiveQuiz = { questions: Question[]; step: number; reveal: boolean; run: string };
type Testimonial = { id: string; name: string; role: string; org: string; quote: string; rating: number; approved: boolean; featured?: boolean };

const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const HEX = /^[a-f0-9]{8,64}$/;
const DAY = 86_400_000;
/** The trainer's travel checklist; labels live in /admin (src/community/AdminDeals.tsx). */
export const TRIP_ITEMS = ["venue", "parking", "contact", "laptop", "adapter", "clicker", "sheet", "qr"];

/** Quiz questions as sent from /admin, checked: 1 to 20, each with 2 to 6 answers and the right one marked. Shared with api/_crew.ts. */
export function cleanQuestions(v: unknown): Question[] {
  return (Array.isArray(v) ? v : []).slice(0, 20).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const options = (Array.isArray(o.options) ? o.options : []).map((v) => str(v, 120)).filter(Boolean).slice(0, 6);
    const answer = Math.round(Number(o.answer));
    const text = str(o.q, 300);
    return text && options.length >= 2 && answer >= 0 && answer < options.length ? [{ q: text, options, answer }] : [];
  });
}

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ACTIONS = new Set([
  "wsurvey", "followups", "followup-send", "live-quiz-save", "live-quiz-step", "live-quiz-admin", "live-quiz", "live-quiz-answer",
  "reviews-page", "testimonial-feature", "trip-save",
]);
const PUBLIC = new Set(["wsurvey", "live-quiz", "live-quiz-answer", "reviews-page"]);

export function createCareActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const getReq = async (id: string) => (HEX.test(id) ? parse<WorkshopRequest>((await redis([["GET", `${K}wreq:${id}`]]))[0]) : null);
  /** A booked workshop opened with its door code. */
  const withKey = async (id: string, k: string) => { const r = await getReq(id); return r?.booking && r.attendKey && HEX.test(k) && k === r.attendKey ? r : null; };
  const quiz = async (id: string) => parse<LiveQuiz>((await redis([["GET", `${K}wlq:${id}`]]))[0]);

  /** Answer counts for one question, and the scoreboard over the questions already revealed. */
  async function tally(id: string, z: LiveQuiz) {
    const q = z.questions[z.step];
    const counts = q ? (await redis(q.options.map((_, o) => ["SCARD", `${K}wlqa:${id}:${z.run}:${z.step}:${o}`]))).map(Number) : [];
    const upTo = Math.min(z.step + (z.reveal ? 1 : 0), z.questions.length);
    const right = upTo > 0 ? ((await redis(z.questions.slice(0, upTo).map((x, n) => ["SMEMBERS", `${K}wlqa:${id}:${z.run}:${n}:${x.answer}`]))) as string[][]) : [];
    const score = new Map<string, number>();
    for (const emails of right) for (const e of emails ?? []) score.set(e, (score.get(e) ?? 0) + 1);
    const top = [...score].sort((a, z2) => z2[1] - a[1]).slice(0, 10);
    const ms = top.length ? (await redis(top.map(([e]) => ["GET", `${K}m:${e}`]))).map((x) => parse<Member>(x)) : [];
    // First names only: the board goes up on a screen.
    return { counts, board: top.map(([, n], i) => ({ name: (ms[i]?.name ?? "Someone").split(/\s+/)[0], score: n })), asked: upTo };
  }
  const view = (z: LiveQuiz) => {
    const q = z.questions[z.step];
    return { step: z.step, total: z.questions.length, reveal: z.reveal, q: q?.q ?? null, options: q?.options ?? [], answer: q && z.reveal ? q.answer : null };
  };

  async function followupList() {
    const t = now();
    const rs = (await requests(redis)).filter((r) => r.booking && (r.status === "booked" || r.status === "done") && !r.followSent
      && r.booking.when + 30 * DAY <= t && r.booking.when + 120 * DAY > t);
    if (!rs.length) return [];
    const rows = await redis(rs.flatMap((r) => [["SCARD", `${K}wattend:${r.id}`], ["LRANGE", `${K}wwalk:${r.id}`, 0, -1]]));
    const titles = await Promise.all(rs.map((r) => (r.course ? readCourse(redis, r.course) : null)));
    return rs.map((r, i) => ({
      id: r.id, org: r.org, title: r.booking!.title, when: r.booking!.when, course: titles[i]?.published ? titles[i]!.title : null,
      people: Number(rows[i * 2]) + ((rows[i * 2 + 1] as string[]) ?? []).filter((w) => (JSON.parse(w) as { email: string }).email).length,
    }));
  }

  return async function careActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (!PUBLIC.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);
    const url = new URL(req.url);
    const q = (k: string) => url.searchParams.get(k) ?? "";

    if (req.method === "GET") {
      if (action === "wsurvey") {
        const r = await withKey(q("id"), q("k"));
        if (!r) return fail("This survey link doesn't work. Ask the host for the current one.", 404);
        return json({ title: r.booking!.title, org: r.org, when: r.booking!.when, open: r.status === "booked" && r.booking!.when > now() });
      }
      if (action === "followups") return json({ items: await followupList() });
      if (action === "live-quiz-admin") {
        const z = await quiz(q("id"));
        if (!z) return json({ questions: [], step: -1, reveal: false, counts: [], board: [], answered: 0 });
        const [answered] = z.step >= 0 && z.step < z.questions.length ? await redis([["SCARD", `${K}wlqby:${q("id")}:${z.run}:${z.step}`]]) : [0];
        return json({ questions: z.questions, step: z.step, reveal: z.reveal, ...(await tally(q("id"), z)), answered: Number(answered) });
      }
      if (action === "live-quiz") {
        const me = await ctx.member(req);
        const r = await withKey(q("id"), q("k"));
        if (!r) return fail("This sign-in code doesn't work.", 404);
        const z = await quiz(r.id);
        if (!me || !z || z.step < 0) return json({ step: -1 });
        const [present] = await redis([["SISMEMBER", `${K}wattend:${r.id}`, me.email]]);
        if (!present) return json({ step: -1 });
        const cur = z.questions[z.step];
        const mine = cur ? (await redis(cur.options.map((_, o) => ["SISMEMBER", `${K}wlqa:${r.id}:${z.run}:${z.step}:${o}`, me.email]))).findIndex((x) => Number(x) === 1) : -1;
        const t = await tally(r.id, z);
        return json({ ...view(z), mine: mine >= 0 ? mine : null, counts: z.reveal ? t.counts : [], board: z.reveal || z.step >= z.questions.length ? t.board : [] });
      }
      if (action === "reviews-page") {
        const rs = (await requests(redis)).filter((r) => r.booking);
        const [rawS, ids] = await redis([["GET", `${K}psess`], ["LRANGE", `${K}testis`, 0, 199]]);
        const sessions = (parse<{ id: string; published: boolean }[]>(rawS) ?? []).filter((s) => s.published);
        const lists = rs.length + sessions.length
          ? ((await redis([...rs.map((r) => ["LRANGE", `${K}wfb:${r.id}`, 0, -1]), ...sessions.map((s) => ["LRANGE", `${K}psfbl:${s.id}`, 0, -1])])) as string[][])
          : [];
        const spread = [0, 0, 0, 0, 0];
        for (const l of lists) for (const f of l ?? []) { const n = Math.round((JSON.parse(f) as { rating: number }).rating); if (n >= 1 && n <= 5) spread[n - 1]++; }
        const count = spread.reduce((n, x) => n + x, 0);
        const testis = (ids as string[])?.length ? (await redis((ids as string[]).map((id) => ["GET", `${K}testi:${id}`]))).map((x) => parse<Testimonial>(x)) : [];
        return json({
          count, average: count ? Math.round((spread.reduce((n, x, i) => n + x * (i + 1), 0) / count) * 10) / 10 : null, spread,
          testimonials: testis.flatMap((x) => (x?.approved && x.featured ? [{ id: x.id, name: x.name, role: x.role, org: x.org, quote: x.quote, rating: x.rating }] : [])),
        }, 200, "public, max-age=300");
      }
      return fail("Method not allowed.", 405);
    }

    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 20_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "wsurvey") {
      if (str(b.website, 200)) return json({ ok: true });
      const r = await withKey(str(b.id, 32), str(b.k, 64));
      if (!r) return fail("This survey link doesn't work.", 404);
      if (r.status !== "booked" || r.booking!.when <= now()) return fail("The survey has closed: the workshop has started.", 409);
      const name = str(b.name, 80);
      const email = str(b.email, 254).toLowerCase();
      if (name.length < 2) return fail("Tell us your name.");
      if (email && !EMAIL.test(email)) return fail("Enter a valid email address, or leave it empty.");
      if (!(await ctx.limit("community-wsurvey", req, 10, 3600))) return fail("Too many answers. Try again in an hour.", 429);
      if (email) {
        const [first] = await redis([["SADD", `${K}wpreby:${r.id}`, email]]);
        if (!first) return fail("You've already answered. Thank you!", 409);
      }
      const level = Math.min(5, Math.max(1, Math.round(Number(b.level) || 1)));
      const hope = str(b.hope, 500), access = str(b.access, 500);
      await redis([
        ["RPUSH", `${K}wpre:${r.id}`, JSON.stringify({ level, hope })],
        ["RPUSH", `${K}wsurv:${r.id}`, JSON.stringify({ name, level, hope, experience: str(b.experience, 500), at: now() })],
        ...(access ? [["RPUSH", `${K}wacc:${r.id}`, JSON.stringify({ name, text: access })]] : []),
      ]);
      return json({ ok: true });
    }

    if (action === "live-quiz-answer") {
      const me = await ctx.member(req);
      if (!me) return fail("Sign in first.", 401);
      const r = await withKey(str(b.id, 32), str(b.k, 64));
      if (!r) return fail("This sign-in code doesn't work.", 404);
      const z = await quiz(r.id);
      const cur = z?.questions[z.step];
      if (!z || !cur || z.reveal) return fail("No question is open right now.", 409);
      const [present] = await redis([["SISMEMBER", `${K}wattend:${r.id}`, me.email]]);
      if (!present) return fail("Sign in at the door first.", 403);
      const choice = Math.round(Number(b.choice));
      if (!(choice >= 0 && choice < cur.options.length)) return fail("Pick an answer.");
      const [first] = await redis([["SADD", `${K}wlqby:${r.id}:${z.run}:${z.step}`, me.email]]);
      if (!first) return fail("You've already answered this one.", 409);
      await redis([["SADD", `${K}wlqa:${r.id}:${z.run}:${z.step}:${choice}`, me.email]]);
      return json({ mine: choice });
    }

    if (action === "testimonial-feature") {
      const id = str(b.id, 32);
      const x = parse<Testimonial>((await redis([["GET", `${K}testi:${id}`]]))[0]);
      if (!x) return fail("No such testimonial.", 404);
      if (b.on === true && !x.approved) return fail("Approve it first.");
      x.featured = b.on === true;
      await redis([["SET", `${K}testi:${id}`, JSON.stringify(x)]]);
      return json({ featured: x.featured });
    }

    const r = await getReq(str(b.id, 32));
    if (!r) return fail("No such workshop.", 404);

    if (action === "trip-save") {
      const done = (Array.isArray(b.done) ? b.done : []).map((x) => str(x, 20)).filter((x, i, a) => TRIP_ITEMS.includes(x) && a.indexOf(x) === i);
      r.trip = { venue: str(b.venue, 300), parking: str(b.parking, 300), contact: str(b.contact, 200), equipment: str(b.equipment, 500), arrival: str(b.arrival, 60), done };
      await saveRequest(redis, r);
      return json({ trip: r.trip });
    }

    if (action === "followup-send") {
      if (!(await followupList()).some((x) => x.id === r.id)) return fail("This workshop isn't due a follow-up (30 to 120 days after, once).", 409);
      r.followSent = now();
      await saveRequest(redis, r);
      const [emails, walks] = (await redis([["SMEMBERS", `${K}wattend:${r.id}`], ["LRANGE", `${K}wwalk:${r.id}`, 0, -1]])) as string[][];
      const people = new Map<string, string>();
      const ms = emails?.length ? (await redis(emails.map((e) => ["GET", `${K}m:${e}`]))).map((x) => parse<Member>(x)) : [];
      (emails ?? []).forEach((e, i) => people.set(e, ms[i]?.name ?? "there"));
      for (const w of (walks ?? []).map((x) => JSON.parse(x) as { name: string; email: string })) if (w.email && !people.has(w.email)) people.set(w.email, w.name);
      const offs = people.size ? await redis([...people.keys()].map((e) => ["SISMEMBER", `${K}nomail`, e])) : [];
      const c = r.course ? await readCourse(redis, r.course) : null;
      if (r.lang === "ar") {
        const linksAr = c?.published
          ? `<p>تابع من حيث توقفت الورشة:</p><ul>${c.lessons.slice(0, 3).map((l) => `<li><a href="${esc(`${url.origin}/courses/${c.slug}/${l.id}`)}">${esc(l.title)}</a></li>`).join("")}</ul>`
          : `<p>واصل التدرّب من خلال <a href="${esc(`${url.origin}/courses`)}">دوراتنا المجانية</a>.</p>`;
        let sentAr = 0;
        for (const [i, [email, name]] of [...people].entries()) {
          if (offs[i]) continue;
          await ctx.send(email, `بعد شهر من "${r.booking!.title}"`, mailWrap(rtl(`<p>مرحباً ${esc(name)}،</p>
<p>مضى شهر على <strong>${esc(r.booking!.title)}</strong> مع ${esc(r.org)}. دقائق قليلة من التدرّب الآن تُبقي ما تعلّمته حاضراً.</p>${linksAr}`)));
          sentAr++;
        }
        return json({ sent: sentAr });
      }
      const links = c?.published
        ? `<p>Pick up where the workshop left off:</p><ul>${c.lessons.slice(0, 3).map((l) => `<li><a href="${esc(`${url.origin}/courses/${c.slug}/${l.id}`)}">${esc(l.title)}</a></li>`).join("")}</ul>`
        : `<p>Keep practising with our <a href="${esc(`${url.origin}/courses`)}">free courses</a>.</p>`;
      let sent = 0;
      for (const [i, [email, name]] of [...people].entries()) {
        if (offs[i]) continue;
        await ctx.send(email, `A month after "${r.booking!.title}"`, mailWrap(`<p>Hi ${esc(name)},</p>
<p>It's been a month since <strong>${esc(r.booking!.title)}</strong> with ${esc(r.org)}. A few minutes of practice now keeps it fresh.</p>${links}`));
        sent++;
      }
      return json({ sent });
    }

    if (action === "live-quiz-save") {
      if (!r.booking) return fail("Book the workshop first.");
      const questions = cleanQuestions(b.questions);
      if (!questions.length) return fail("Add at least one question with 2 or more answers and the right one marked.");
      const z: LiveQuiz = { questions, step: -1, reveal: false, run: random(4) };
      await redis([["SET", `${K}wlq:${r.id}`, JSON.stringify(z)]]);
      return json(z);
    }

    // live-quiz-step
    const z = await quiz(r.id);
    if (!z) return fail("Write the quiz first.", 404);
    const step = Math.round(Number(b.step));
    if (!(step >= -1 && step <= z.questions.length)) return fail("No such question.");
    z.step = step;
    z.reveal = b.reveal === true && step >= 0 && step < z.questions.length;
    await redis([["SET", `${K}wlq:${r.id}`, JSON.stringify(z)]]);
    return json({ step: z.step, reveal: z.reveal });
  };
}
