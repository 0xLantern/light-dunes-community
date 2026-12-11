// Free taster courses: the owner writes them at /admin; anyone can read the catalogue and the
// first lesson, and the free sign-in opens the rest. Progress, quizzes and certificates are per
// member. Lesson questions use the lesson Q&A in _community.ts with slugs "<course>/<lesson>".
// Spec: docs/superpowers/specs/2026-12-06-courses-design.md
// Keys, under community:v1:
//   course:<slug>         JSON Course (quiz answers included: never sent to members)
//   courses               list of slugs, in catalogue order
//   cprog:<slug>:<email>  JSON { done: lessonId[], cert?: id }
//   cstart:<slug>         set of emails who started;  cdone:<slug> set who finished
//   mycourses:<email>     set of slugs the member started
//   cert:<id>             JSON { name, course, slug, at }
//   wreqn:<slug>          workshop requests that named this course (written by _workshops.ts)
//   cview:<slug>          public views of the course page;  wbooked:<slug>  booked workshops (_bookings.ts)
//   followq               follow-up emails due 3 days after finishing (sent by _outreach.ts)
//   cdrip:<slug>:<email>  JSON nudge due 5 days after the last lesson done;  cdrips  set of "<slug>|<email>" (_learning.ts)
import { K, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
/** why: shown after a wrong answer (batch 5). */
type Quiz = { q: string; options: string[]; answer: number; why?: string };
/** bodyAr: the lesson in Arabic, shown when the visitor chose Arabic (batch 5). */
export type Lesson = { id: string; title: string; body: string; video?: string; worksheet?: string; quiz?: Quiz[]; bodyAr?: string };
export type Course = {
  slug: string; title: string; summary: string; audience: string; level: string; minutes: number;
  published: boolean; lessons: Lesson[]; at: number;
  /** Shown instead of title and summary when the visitor chose Arabic. */
  titleAr?: string; summaryAr?: string;
};
export type Progress = { done: string[]; cert?: string };

const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max + 1) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

export const SLUG = /^[a-z0-9-]{1,40}$/;
export const AUDIENCES = ["everyone", "churches", "nonprofits", "teams"];
const LEVELS = ["beginner", "intermediate", "advanced"];

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A YouTube or Vimeo link as its privacy-friendly embed URL; null for anything else. */
export function embedUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\./, "");
  const yt = host === "youtu.be" ? u.pathname.slice(1)
    : host === "youtube.com" || host === "youtube-nocookie.com" ? (u.searchParams.get("v") ?? /^\/(?:embed|shorts)\/([\w-]+)/.exec(u.pathname)?.[1]) : null;
  if (yt && /^[\w-]{6,20}$/.test(yt)) return `https://www.youtube-nocookie.com/embed/${yt}`;
  const vimeo = host === "vimeo.com" ? /^\/(\d{5,12})$/.exec(u.pathname)?.[1] : host === "player.vimeo.com" ? /^\/video\/(\d{5,12})$/.exec(u.pathname)?.[1] : null;
  return vimeo ? `https://player.vimeo.com/video/${vimeo}?dnt=1` : null;
}

const httpsUrl = (raw: string) => { try { return new URL(raw).protocol === "https:" && raw.length <= 500; } catch { return false; } };

/** Reads a course and a member's progress; shared with api/_teams.ts. */
export async function readCourse(redis: Deps["redis"], slug: string): Promise<Course | null> {
  return SLUG.test(slug) ? parse<Course>((await redis([["GET", `${K}course:${slug}`]]))[0]) : null;
}
export const progressKey = (slug: string, email: string) => `${K}cprog:${slug}:${email}`;
/** Marks a course started for a member (catalogue numbers and the Home card). */
export const startCmds = (slug: string, email: string) => [["SADD", `${K}cstart:${slug}`, email], ["SADD", `${K}mycourses:${email}`, slug]];

export function createCoursesActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const key = (slug: string) => `${K}course:${slug}`;

  async function allCourses(): Promise<Course[]> {
    const [slugs] = (await redis([["LRANGE", `${K}courses`, 0, -1]])) as string[][];
    if (!slugs?.length) return [];
    return (await redis(slugs.map((s) => ["GET", key(s)]))).map((r) => parse<Course>(r)).filter((c): c is Course => c !== null);
  }

  async function progress(slug: string, email: string): Promise<Progress> {
    return parse<Progress>((await redis([["GET", progressKey(slug, email)]]))[0]) ?? { done: [] };
  }

  /** Validates the owner's course; returns the course or an error message. */
  function validate(b: Record<string, unknown>, old: Course | null): Course | string {
    const slug = str(b.slug, 40);
    if (!SLUG.test(slug)) return "Use a short web name: lowercase letters, numbers and dashes.";
    const title = str(b.title, 80);
    const summary = str(b.summary, 300);
    if (title.length < 3 || title.length > 80) return "Give the course a title, 3 to 80 characters.";
    if (summary.length > 300) return "Keep the summary to 300 characters.";
    const audience = AUDIENCES.includes(str(b.audience, 20)) ? str(b.audience, 20) : "everyone";
    const level = LEVELS.includes(str(b.level, 20)) ? str(b.level, 20) : "beginner";
    const minutes = Math.min(600, Math.max(0, Math.round(Number(b.minutes) || 0)));
    const raw = Array.isArray(b.lessons) ? b.lessons : [];
    if (raw.length < 1 || raw.length > 30) return "A course needs 1 to 30 lessons.";
    const lessons: Lesson[] = [];
    const ids = new Set<string>();
    for (const [i, x] of raw.entries()) {
      const l = (x ?? {}) as Record<string, unknown>;
      const n = `Lesson ${i + 1}`;
      const id = SLUG.test(str(l.id, 40)) ? str(l.id, 40) : random(3);
      if (ids.has(id)) return `${n}: two lessons share the id "${id}".`;
      ids.add(id);
      const lt = str(l.title, 80);
      const body = typeof l.body === "string" ? l.body.trim() : "";
      if (lt.length < 2 || lt.length > 80) return `${n}: give it a title, 2 to 80 characters.`;
      if (body.length > 20_000) return `${n}: keep the text under 20,000 characters.`;
      const lesson: Lesson = { id, title: lt, body };
      const bodyAr = typeof l.bodyAr === "string" ? l.bodyAr.trim() : "";
      if (bodyAr.length > 20_000) return `${n}: keep the Arabic text under 20,000 characters.`;
      if (bodyAr) lesson.bodyAr = bodyAr;
      const v = str(l.video, 500);
      if (v) {
        const e = embedUrl(v);
        if (!e) return `${n}: videos must be a YouTube or Vimeo link.`;
        lesson.video = e;
      }
      const w = str(l.worksheet, 500);
      if (w) {
        if (!httpsUrl(w)) return `${n}: the worksheet must be an https link.`;
        lesson.worksheet = w;
      }
      const qs = Array.isArray(l.quiz) ? l.quiz : [];
      if (qs.length > 5) return `${n}: up to 5 quiz questions.`;
      if (qs.length) {
        lesson.quiz = [];
        for (const qx of qs) {
          const q = (qx ?? {}) as Record<string, unknown>;
          const text = str(q.q, 200);
          const options = Array.isArray(q.options) ? q.options.map((o) => str(o, 120)).filter(Boolean) : [];
          const answer = Number(q.answer);
          if (!text || options.length < 2 || options.length > 4 || options.some((o) => o.length > 120)) return `${n}: each quiz question needs text and 2 to 4 options.`;
          if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) return `${n}: pick the right answer for each question.`;
          const why = typeof q.why === "string" ? q.why.trim().slice(0, 300) : "";
          lesson.quiz.push({ q: text, options, answer, ...(why ? { why } : {}) });
        }
      }
      lessons.push(lesson);
    }
    const titleAr = str(b.titleAr, 100), summaryAr = str(b.summaryAr, 300);
    return {
      slug, title, summary, audience, level, minutes, published: b.published === true, lessons, at: old?.at ?? now(),
      ...(titleAr ? { titleAr } : {}), ...(summaryAr ? { summaryAr } : {}),
    };
  }

  const card = (c: Course) => ({
    slug: c.slug, title: c.title, summary: c.summary, audience: c.audience, level: c.level, minutes: c.minutes, lessons: c.lessons.length,
    titleAr: c.titleAr ?? "", summaryAr: c.summaryAr ?? "",
  });

  async function readBody(req: Request, max = 10_000): Promise<Record<string, unknown> | Response> {
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    try {
      const raw = await req.text();
      if (raw.length > max) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  const ACTIONS = new Set(["courses", "course", "certificate", "course-save", "course-delete", "course-stats", "lesson-done", "my-courses"]);

  return async function coursesActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const url = new URL(req.url);
    const isGet = req.method === "GET";

    // Public reads.
    if (action === "courses" && isGet) {
      const all = await allCourses();
      if (req.headers.has("authorization") && (await ctx.isOwner(req))) return json({ items: all });
      return json({ items: all.filter((c) => c.published).map(card) }, 200, "public, max-age=60");
    }
    if (action === "certificate" && isGet) {
      const id = url.searchParams.get("id") ?? "";
      const cert = /^[a-f0-9]{8,32}$/.test(id) ? parse<{ name: string; course: string; slug: string; at: number; revoked?: number }>((await redis([["GET", `${K}cert:${id}`]]))[0]) : null;
      if (!cert) return fail("No such certificate.", 404);
      // The course's Arabic title for the Arabic certificate (batch 6). A short cache, so a revoked certificate shows quickly.
      const courseAr = cert.slug ? (await readCourse(redis, cert.slug))?.titleAr ?? "" : "";
      return json({ ...cert, courseAr }, 200, "public, max-age=60");
    }
    if (action === "course" && isGet) {
      const c = await readCourse(redis, url.searchParams.get("slug") ?? "");
      if (!c?.published) return fail("No such course.", 404);
      if (!req.headers.has("authorization")) await redis([["INCR", `${K}cview:${c.slug}`]]);
      const me = await ctx.member(req);
      const prog = me ? await progress(c.slug, me.email) : null;
      // The first lesson is the open taster; the rest need the free sign-in. Answers stay here.
      const lessons = c.lessons.map((l, i) => (me || i === 0
        ? { id: l.id, title: l.title, body: l.body, bodyAr: l.bodyAr ?? "", video: l.video, worksheet: l.worksheet, quiz: l.quiz?.map((q) => ({ q: q.q, options: q.options })) }
        : { id: l.id, title: l.title, locked: true }));
      return json({ ...card(c), lessons, signedIn: !!me, done: prog?.done ?? [], cert: prog?.cert ?? null });
    }

    // Owner.
    if (action === "course-save" || action === "course-delete" || action === "course-stats") {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "course-stats") {
        const all = await allCourses();
        if (!all.length) return json({ items: [] });
        const keys = (s: string) => [["GET", `${K}cview:${s}`], ["SCARD", `${K}cstart:${s}`], ["SCARD", `${K}cdone:${s}`], ["GET", `${K}wreqn:${s}`], ["GET", `${K}wbooked:${s}`]];
        const counts = (await redis(all.flatMap((c) => keys(c.slug)))).map((n) => Number(n) || 0);
        return json({ items: all.map((c, i) => {
          const [views, started, finished, requests, booked] = counts.slice(i * 5, i * 5 + 5);
          return { slug: c.slug, title: c.title, published: c.published, views, started, finished, requests, booked };
        }) });
      }
      const b = await readBody(req, 250_000);
      if (b instanceof Response) return b;
      if (action === "course-delete") {
        const slug = str(b.slug, 40);
        if (!SLUG.test(slug)) return fail("No such course.", 404);
        await redis([["DEL", key(slug)], ["LREM", `${K}courses`, 0, slug]]);
        return json({ ok: true });
      }
      const old = await readCourse(redis, str(b.slug, 40));
      const c = validate(b, old);
      if (typeof c === "string") return fail(c);
      await redis([["SET", key(c.slug), JSON.stringify(c)], ...(old ? [] : [["RPUSH", `${K}courses`, c.slug]])]);
      return json({ course: c });
    }

    // Members.
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    if (action === "my-courses") {
      const [slugs] = (await redis([["SMEMBERS", `${K}mycourses:${me.email}`]])) as string[][];
      if (!slugs?.length) return json({ items: [] });
      const rows = await redis(slugs.flatMap((s) => [["GET", key(s)], ["GET", progressKey(s, me.email)]]));
      const items = slugs.flatMap((_, i) => {
        const c = parse<Course>(rows[i * 2]);
        if (!c?.published) return [];
        const p = parse<Progress>(rows[i * 2 + 1]) ?? { done: [] };
        const next = c.lessons.find((l) => !p.done.includes(l.id));
        return [{ slug: c.slug, title: c.title, done: c.lessons.filter((l) => p.done.includes(l.id)).length, total: c.lessons.length, next: next?.id ?? null, cert: p.cert ?? null }];
      });
      return json({ items });
    }

    // lesson-done
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const c = await readCourse(redis, str(b.slug, 40));
    const lesson = c?.published ? c.lessons.find((l) => l.id === str(b.lesson, 40)) : undefined;
    if (!c || !lesson) return fail("No such lesson.", 404);
    const p = await progress(c.slug, me.email);
    if (lesson.quiz?.length) {
      const answers = Array.isArray(b.answers) ? b.answers : [];
      const correct = lesson.quiz.map((q, i) => answers[i] === q.answer);
      // Counts for the owner's quiz report (api/_learning.ts quiz-report).
      await redis([["HINCRBY", `${K}qtry:${c.slug}`, lesson.id, 1], ...correct.flatMap((ok, i) => (ok ? [] : [["HINCRBY", `${K}qmiss:${c.slug}`, `${lesson.id}:${i}`, 1]]))]);
      // Explanations only for the questions answered wrong, so the right answers aren't handed out.
      if (correct.includes(false)) return json({ passed: false, correct, why: lesson.quiz.map((q, i) => (correct[i] ? null : q.why ?? null)), done: p.done, cert: p.cert ?? null });
    }
    const cmds: (string | number)[][] = p.done.length === 0 ? startCmds(c.slug, me.email) : [];
    if (!p.done.includes(lesson.id)) p.done.push(lesson.id);
    const finished = c.lessons.every((l) => p.done.includes(l.id));
    if (finished && !p.cert) {
      p.cert = random(8);
      cmds.push(
        ["SET", `${K}cert:${p.cert}`, JSON.stringify({ name: me.name, course: c.title, slug: c.slug, at: now() })], ["SADD", `${K}cdone:${c.slug}`, me.email],
        ["RPUSH", `${K}followq`, JSON.stringify({ email: me.email, name: me.name, slug: c.slug, title: c.title, due: now() + 3 * 86_400_000 })],
      );
      await notify(redis, me.email, { kind: "course", text: `You finished "${c.title}". Your certificate is ready.`, href: `/certificate/${p.cert}` }, random(8), now());
    }
    const drip = `${c.slug}|${me.email}`;
    if (finished) cmds.push(["SREM", `${K}cdrips`, drip], ["DEL", `${K}cdrip:${c.slug}:${me.email}`]);
    else {
      const next = c.lessons.find((l) => !p.done.includes(l.id));
      cmds.push(["SADD", `${K}cdrips`, drip], ["SET", `${K}cdrip:${c.slug}:${me.email}`, JSON.stringify({ email: me.email, name: me.name, slug: c.slug, title: c.title, next: next?.id ?? "", nextTitle: next?.title ?? "", due: now() + 5 * 86_400_000 })]);
    }
    cmds.push(["SET", progressKey(c.slug, me.email), JSON.stringify(p)]);
    await redis(cmds);
    return json({ passed: true, done: p.done, cert: p.cert ?? null });
  };
}
