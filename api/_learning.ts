// Learning beyond one course: reviews, learning paths with their own certificate, the nudge for a
// stalled course, gifting a course to a friend, and the team leader's dashboard.
// Spec: docs/superpowers/specs/2026-12-06-workshops-3-design.md
// Keys, under community:v1:
//   crev:<slug>          JSON Review[] for a course;  creviewby:<slug>  set of emails who reviewed
//   paths                JSON Path[]
//   pcert:<path>:<email> certificate id for a finished path (cert:<id> as in api/_courses.ts, kind "path")
//   cdrip:* / cdrips     written by api/_courses.ts;  cdripped  set of "<slug>|<email>" already nudged
//   qtry:<slug> / qmiss:<slug>  quiz attempt counts, written by api/_courses.ts (read by quiz-report)
//   mreport              the last "YYYY-MM" the monthly owner report was handled for
// Spec (batch 4): docs/superpowers/specs/2026-12-06-workshops-4-design.md
import { K, type Deps, type Member } from "./_community.js";
import { mailWrap } from "./_bookings.js";
import { readCourse, progressKey, SLUG, type Course, type Progress } from "./_courses.js";
import type { WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
type Review = { id: string; name: string; rating: number; text: string; at: number; approved: boolean };
type Path = { slug: string; title: string; summary: string; courses: string[] };
type Drip = { email: string; name: string; slug: string; title: string; next: string; nextTitle: string; due: number };
type Team = { id: string; name: string; slug: string; leader: string; members: string[] };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sends the due "your next lesson is waiting" nudges, once per person per course. Run by workshop-tick. */
export async function dripTick(ctx: Deps, origin: string): Promise<number> {
  const { redis } = ctx;
  const now = (ctx.now ?? Date.now)();
  const [keys] = (await redis([["SMEMBERS", `${K}cdrips`]])) as string[][];
  let sent = 0;
  for (const key of keys ?? []) {
    const cut = key.indexOf("|");
    const slug = key.slice(0, cut);
    const email = key.slice(cut + 1);
    const d = parse<Drip>((await redis([["GET", `${K}cdrip:${slug}:${email}`]]))[0]);
    if (d && d.due > now) continue;
    await redis([["SREM", `${K}cdrips`, key], ["DEL", `${K}cdrip:${slug}:${email}`]]);
    if (!d) continue;
    const [off, done, fresh] = await redis([["SISMEMBER", `${K}nomail`, email], ["SISMEMBER", `${K}cdone:${slug}`, email], ["SADD", `${K}cdripped`, key]]);
    if (off || done || !fresh) continue;
    const link = `${origin}/courses/${d.slug}${d.next ? `/${d.next}` : ""}`;
    await ctx.send(email, `"${d.nextTitle || d.title}" is waiting for you`, mailWrap(`
<p>Hi ${esc(d.name)},</p>
<p>You're part way through <strong>${esc(d.title)}</strong>. The next lesson${d.nextTitle ? `, ${esc(d.nextTitle)},` : ""} takes only a few minutes.</p>
<p><a href="${esc(link)}">Pick up where you left off</a></p>
<p style="font-size:12px;color:#8a7a6a">We send this once per course.</p>`));
    sent++;
  }
  return sent;
}

/** Hash replies come back as a flat [field, value, ...] list. */
const hash = (flat: unknown) => {
  const a = Array.isArray(flat) ? (flat as string[]) : [];
  const m = new Map<string, number>();
  for (let i = 0; i + 1 < a.length; i += 2) m.set(a[i], Number(a[i + 1]) || 0);
  return m;
};
const monthKey = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/** On the first tick of a month, emails the owner last month's numbers. The very first run only records the month. */
export async function reportTick(ctx: Deps, origin: string, ownerEmail: string): Promise<boolean> {
  if (!ownerEmail) return false;
  const { redis } = ctx;
  const now = (ctx.now ?? Date.now)();
  const key = monthKey(now);
  const [last] = await redis([["GET", `${K}mreport`]]);
  if (last === key) return false;
  await redis([["SET", `${K}mreport`, key]]);
  if (typeof last !== "string") return false;
  const [y, m] = key.split("-").map(Number);
  const { label, lines } = await monthNumbers(redis, monthKey(Date.UTC(y, m - 2, 1)));
  await ctx.send(ownerEmail, `Light Dunes in ${label}`, mailWrap(`<p>Here's how ${esc(label)} went.</p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><p><a href="${esc(`${origin}/admin`)}">Open the admin page</a></p>`));
  return true;
}

/** One month's numbers ("YYYY-MM"), for the monthly email and the admin page. */
export async function monthNumbers(redis: Deps["redis"], month: string): Promise<{ label: string; lines: string[] }> {
  const [y, m] = month.split("-").map(Number);
  const start = Date.UTC(y, m - 1, 1), end = Date.UTC(y, m, 1);
  const inMonth = (ms: number | undefined) => typeof ms === "number" && ms >= start && ms < end;
  const label = new Date(start).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  const [ids, slugs] = (await redis([["LRANGE", `${K}wreqs`, 0, -1], ["LRANGE", `${K}courses`, 0, -1]])) as string[][];
  const rs = (ids?.length ? (await redis(ids.map((id) => ["GET", `${K}wreq:${id}`]))).map((x) => parse<WorkshopRequest>(x)) : []).filter((x): x is WorkshopRequest => !!x);
  const paid = new Map<string, number>();
  for (const r of rs) if (r.invoice && inMonth(r.invoice.paidAt)) paid.set(r.invoice.currency, (paid.get(r.invoice.currency) ?? 0) + r.invoice.items.reduce((n, x) => n + x.amount, 0));
  let completions = 0, reviews = 0;
  for (const slug of slugs ?? []) {
    const [emails, rawRev] = (await redis([["SMEMBERS", `${K}cdone:${slug}`], ["GET", `${K}crev:${slug}`]])) as [string[], unknown];
    reviews += (parse<Review[]>(rawRev) ?? []).filter((x) => inMonth(x.at)).length;
    const progs = emails?.length ? (await redis(emails.map((e) => ["GET", progressKey(slug, e)]))).map((x) => parse<Progress>(x)) : [];
    const certs = progs.length ? (await redis(progs.map((p) => ["GET", `${K}cert:${p?.cert ?? "none"}`]))).map((x) => parse<{ at: number }>(x)) : [];
    completions += certs.filter((c) => inMonth(c?.at)).length;
  }
  const lines = [
    `Workshop requests: ${rs.filter((r) => inMonth(r.at)).length}`,
    `Workshops held: ${rs.filter((r) => inMonth(r.booking?.when)).length}`,
    `Course completions: ${completions}`,
    `New course reviews: ${reviews}`,
    `Invoices paid: ${paid.size ? [...paid].map(([c, n]) => `${c} ${n.toFixed(2)}`).join(", ") : "none"}`,
  ];
  return { label, lines };
}

const ACTIONS = new Set([
  "course-review", "reviews", "course-reviews", "course-review-moderate", "paths", "paths-save", "path", "path-cert", "course-gift", "team-dashboard",
  "quiz-report", "member-badges",
]);
const OWNER = new Set(["course-reviews", "course-review-moderate", "paths-save", "quiz-report"]);

export function createLearningActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const reviewsOf = async (slug: string) => parse<Review[]>((await redis([["GET", `${K}crev:${slug}`]]))[0]) ?? [];
  const allPaths = async () => parse<Path[]>((await redis([["GET", `${K}paths`]]))[0]) ?? [];
  const card = (c: Course) => ({ slug: c.slug, title: c.title, summary: c.summary, audience: c.audience, level: c.level, minutes: c.minutes, lessons: c.lessons.length });
  async function published(slugs: string[]): Promise<Course[]> {
    return (await Promise.all(slugs.map((s) => readCourse(redis, s)))).filter((c): c is Course => !!c?.published);
  }

  async function dashboard(me: Member) {
    const [ids] = (await redis([["SMEMBERS", `${K}teams:${me.email}`]])) as string[][];
    const led = (ids?.length ? (await redis(ids.map((id) => ["GET", `${K}team:${id}`]))).map((r) => parse<Team>(r)) : []).filter((x): x is Team => x?.leader === me.email);
    const courses = new Map((await Promise.all([...new Set(led.map((x) => x.slug))].map((s) => readCourse(redis, s)))).flatMap((c) => (c ? [[c.slug, c] as [string, Course]] : [])));
    // Workshops attended, from every booked request's sign-in list.
    const [reqIds] = (await redis([["LRANGE", `${K}wreqs`, 0, -1]])) as string[][];
    const rs = (reqIds?.length ? (await redis(reqIds.map((id) => ["GET", `${K}wreq:${id}`]))).map((r) => parse<WorkshopRequest>(r)) : []).filter((r): r is WorkshopRequest => !!r?.booking);
    const attendance = rs.length ? ((await redis(rs.map((r) => ["SMEMBERS", `${K}wattend:${r.id}`]))) as string[][]) : [];
    const people = await Promise.all([...new Set(led.flatMap((x) => x.members))].map(async (email) => {
      const m = parse<Member>((await redis([["GET", `${K}m:${email}`]]))[0]);
      const progress = await Promise.all(led.filter((x) => x.members.includes(email)).map(async (x) => {
        const c = courses.get(x.slug);
        const p = parse<Progress>((await redis([["GET", progressKey(x.slug, email)]]))[0]) ?? { done: [] };
        return { team: x.name, course: c?.title ?? x.slug, done: c ? c.lessons.filter((l) => p.done.includes(l.id)).length : 0, total: c?.lessons.length ?? 0, cert: p.cert ?? null };
      }));
      const workshops = rs.filter((_, i) => attendance[i]?.includes(email)).map((r) => ({ title: r.booking!.title, when: r.booking!.when }));
      return { name: m?.name ?? "A member", progress, workshops };
    }));
    return {
      teams: led.map((x) => ({ id: x.id, name: x.name, course: courses.get(x.slug)?.title ?? x.slug, size: x.members.length })),
      people: people.sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  return async function learningActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (OWNER.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (action === "reviews") {
        const slug = url.searchParams.get("slug") ?? "";
        if (!SLUG.test(slug)) return fail("No such course.", 404);
        const ok = (await reviewsOf(slug)).filter((r) => r.approved);
        const me = await ctx.member(req);
        const [done, reviewed] = me ? await redis([["SISMEMBER", `${K}cdone:${slug}`, me.email], ["SISMEMBER", `${K}creviewby:${slug}`, me.email]]) : [0, 0];
        return json({
          items: ok.map((r) => ({ id: r.id, name: r.name, rating: r.rating, text: r.text, at: r.at })),
          average: ok.length ? Math.round((ok.reduce((n, r) => n + r.rating, 0) / ok.length) * 10) / 10 : null,
          canReview: !!done && !reviewed,
        });
      }
      if (action === "course-reviews") {
        const [slugs] = (await redis([["LRANGE", `${K}courses`, 0, -1]])) as string[][];
        const lists = await Promise.all((slugs ?? []).map(async (s) => (await reviewsOf(s)).map((r) => ({ ...r, slug: s }))));
        return json({ items: lists.flat().sort((a, z) => Number(a.approved) - Number(z.approved) || z.at - a.at) });
      }
      if (action === "paths") {
        const ps = await allPaths();
        // The owner (sending the auth header) gets the raw list to edit.
        if (req.headers.has("authorization") && (await ctx.isOwner(req))) return json({ items: ps });
        const out = await Promise.all(ps.map(async (p) => ({ slug: p.slug, title: p.title, summary: p.summary, courses: (await published(p.courses)).map(card) })));
        return json({ items: out.filter((p) => p.courses.length) });
      }
      if (action === "path") {
        const p = (await allPaths()).find((x) => x.slug === url.searchParams.get("slug"));
        const cs = p ? await published(p.courses) : [];
        if (!p || !cs.length) return fail("No such path.", 404);
        const me = await ctx.member(req);
        const flags = me ? await redis([...cs.map((c) => ["SISMEMBER", `${K}cdone:${c.slug}`, me.email]), ["GET", `${K}pcert:${p.slug}:${me.email}`]]) : [];
        return json({
          slug: p.slug, title: p.title, summary: p.summary, signedIn: !!me,
          courses: cs.map((c, i) => ({ ...card(c), finished: !!flags[i] })),
          cert: typeof flags[cs.length] === "string" ? flags[cs.length] : null,
        });
      }
      if (action === "quiz-report") {
        const c = await readCourse(redis, url.searchParams.get("slug") ?? "");
        if (!c) return fail("No such course.", 404);
        const [tries, misses] = await redis([["HGETALL", `${K}qtry:${c.slug}`], ["HGETALL", `${K}qmiss:${c.slug}`]]);
        const t = hash(tries), m = hash(misses);
        return json({ items: c.lessons.flatMap((l) => (l.quiz ?? []).map((q, i) => ({ lesson: l.id, lessonTitle: l.title, q: q.q, tries: t.get(l.id) ?? 0, misses: m.get(`${l.id}:${i}`) ?? 0 }))) });
      }
      if (action === "member-badges") {
        // Workspace only: signed-in members see each other's finished courses and paths.
        if (!(await ctx.member(req))) return fail("Sign in first.", 401);
        const code = url.searchParams.get("code") ?? "";
        const [email] = /^[a-f0-9]{8}$/.test(code) ? await redis([["GET", `${K}code:${code}`]]) : [null];
        if (typeof email !== "string") return json({ items: [] });
        const [slugs] = (await redis([["LRANGE", `${K}courses`, 0, -1]])) as string[][];
        const cs = await published(slugs ?? []);
        const ps = await allPaths();
        const flags = cs.length || ps.length
          ? await redis([...cs.map((c) => ["SISMEMBER", `${K}cdone:${c.slug}`, email]), ...ps.map((p) => ["GET", `${K}pcert:${p.slug}:${email}`])])
          : [];
        return json({ items: [
          ...cs.filter((_, i) => flags[i]).map((c) => ({ slug: c.slug, title: c.title, kind: "course" })),
          ...ps.filter((_, i) => typeof flags[cs.length + i] === "string").map((p) => ({ slug: p.slug, title: p.title, kind: "path" })),
        ] });
      }
      if (action === "team-dashboard") {
        const me = await ctx.member(req);
        return me ? json(await dashboard(me)) : fail("Sign in first.", 401);
      }
      return fail("Method not allowed.", 405);
    }

    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 50_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "paths-save") {
      const seen = new Set<string>();
      const paths: Path[] = (Array.isArray(b.paths) ? b.paths : []).slice(0, 20).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const slug = str(o.slug, 40);
        const title = str(o.title, 100);
        if (!SLUG.test(slug) || seen.has(slug) || title.length < 2) return [];
        seen.add(slug);
        const courses = (Array.isArray(o.courses) ? o.courses : []).map((c) => str(c, 40)).filter((c) => SLUG.test(c)).slice(0, 12);
        return [{ slug, title, summary: str(o.summary, 400), courses: [...new Set(courses)] }];
      });
      await redis([["SET", `${K}paths`, JSON.stringify(paths)]]);
      return json({ items: paths });
    }

    if (action === "course-review-moderate") {
      const slug = str(b.slug, 40);
      const list = await reviewsOf(slug);
      const i = list.findIndex((r) => r.id === str(b.id, 32));
      if (i < 0) return fail("No such review.", 404);
      if (b.approve === true) list[i].approved = true;
      else list.splice(i, 1);
      await redis([["SET", `${K}crev:${slug}`, JSON.stringify(list)]]);
      return json({ ok: true });
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (action === "course-review") {
      const slug = str(b.slug, 40);
      const [done] = SLUG.test(slug) ? await redis([["SISMEMBER", `${K}cdone:${slug}`, me.email]]) : [0];
      if (!done) return fail("Finish the course first, then tell us what you thought.", 403);
      const [first] = await redis([["SADD", `${K}creviewby:${slug}`, me.email]]);
      if (!first) return fail("You've already reviewed this course. Thank you!", 409);
      const list = await reviewsOf(slug);
      list.push({ id: random(4), name: me.name, rating: Math.min(5, Math.max(1, Math.round(Number(b.rating) || 5))), text: str(b.text, 500), at: now(), approved: false });
      await redis([["SET", `${K}crev:${slug}`, JSON.stringify(list.slice(-500))]]);
      return json({ ok: true });
    }

    if (action === "path-cert") {
      const p = (await allPaths()).find((x) => x.slug === str(b.slug, 40));
      const cs = p ? await published(p.courses) : [];
      if (!p || !cs.length) return fail("No such path.", 404);
      const flags = await redis([...cs.map((c) => ["SISMEMBER", `${K}cdone:${c.slug}`, me.email]), ["GET", `${K}pcert:${p.slug}:${me.email}`]]);
      if (typeof flags[cs.length] === "string") return json({ cert: flags[cs.length] });
      if (flags.slice(0, cs.length).some((f) => !f)) return fail("Finish every course in the path first.", 403);
      const id = random(8);
      await redis([
        ["SET", `${K}cert:${id}`, JSON.stringify({ name: me.name, course: p.title, slug: "", kind: "path", at: now() })],
        ["SET", `${K}pcert:${p.slug}:${me.email}`, id],
      ]);
      return json({ cert: id });
    }

    // course-gift
    const c = await readCourse(redis, str(b.slug, 40));
    if (!c?.published) return fail("No such course.", 404);
    const to = str(b.email, 254).toLowerCase();
    const name = str(b.name, 60);
    if (!EMAIL.test(to)) return fail("Enter your friend's email address.");
    if (to === me.email) return fail("That's your own email.");
    if (!(await ctx.limit("community-course-gift", req, 5, 86_400))) return fail("You've sent a lot of invites today. Try again tomorrow.", 429);
    const link = `${url.origin}/courses/${c.slug}?ref=${me.code}`;
    await ctx.send(to, `${me.name} thinks you'd like "${c.title}"`, mailWrap(`
<p>Hi${name ? ` ${esc(name)}` : ""},</p>
<p>${esc(me.name)} invited you to a free course from Light Dunes: <strong>${esc(c.title)}</strong>.</p>
${c.summary ? `<p>${esc(c.summary)}</p>` : ""}
<p><a href="${esc(link)}">Start the course</a>. It's free, and the first lesson opens without signing in.</p>`));
    return json({ ok: true });
  };
}
