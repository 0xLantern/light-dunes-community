// The community's members and lesson questions, behind /api/community.
//
// Members sign in with an emailed link (no passwords). A member gets a
// referral code; their link to the business site carries it as
// utm_source=va-<code>, which the enquiry form already records, so a referred
// enquiry names its VA with no change to the enquiry pipeline.
//
// Questions are held until the owner answers them; only answered questions are
// shown. The owner authenticates with WORK_PASSWORD, the same secret as HQ.
//
// Storage, all under community:v1: in the site's Redis:
//   login:<token>  email, 15 minutes (a sign-in link)
//   sess:<id>      email, 90 days (the session cookie names this)
//   m:<email>      member JSON
//   code:<code>    email (who owns a referral code)
//   q:<id>         question JSON
//   pending        set of question ids awaiting the owner
//   lq:<slug>      list of answered question ids, oldest first
import { getLesson } from "../src/data/lessons.js";

export type Cmd = (string | number)[];

export const K = "community:v1:";
export const COOKIE = "xdc_session";
const SESSION_SECONDS = 90 * 24 * 60 * 60;
const LOGIN_SECONDS = 15 * 60;

export type Member = {
  email: string;
  name: string;
  code: string;
  joined: number;
  // Profile, edited in the workspace (api/_workspace.ts).
  headline?: string;
  bio?: string;
  website?: string;
  tags?: string[];
  /** Avatar version; 0 or absent means none (initials are shown). */
  avatar?: number;
  /** Supporter badge until this time (ms), from a confirmed donation (api/_plans.ts). */
  proUntil?: number;
  /** Open to mentoring requests, and volunteering as a welcome buddy (api/_people.ts). */
  mentor?: boolean;
  buddy?: boolean;
  /** Set by the owner (api/_admin.ts): can read, cannot post. */
  suspended?: boolean;
};
export type Question = {
  id: string;
  lesson: string;
  email: string;
  name: string;
  text: string;
  at: number;
  status: "pending" | "answered" | "rejected";
  answer?: string;
  answeredAt?: number;
};

export type Deps = {
  redis: (cmds: Cmd[]) => Promise<unknown[]>;
  /** Per-IP limit for a named action; true when under it. */
  limit: (name: string, req: Request, max: number, windowSec: number) => Promise<boolean>;
  /** Send one email; false when it could not be sent. */
  send: (to: string, subject: string, html: string) => Promise<boolean>;
  /** The owner's secret (WORK_PASSWORD). Admin actions are off without it. */
  ownerSecret: string | undefined;
  now?: () => number;
  random?: (bytes: number) => string;
};

/** Add a notification to a member's list, newest first, keeping the last 100. */
export async function notify(
  redis: Deps["redis"],
  email: string,
  item: { kind: string; text: string; href: string },
  id: string,
  at: number,
): Promise<void> {
  await redis([
    ["LPUSH", `${K}n:${email}`, JSON.stringify({ id, at, ...item })],
    ["LTRIM", `${K}n:${email}`, 0, 99],
  ]);
}

/** Record an owner action for the admin audit log, newest first, keeping the last 200. */
export async function audit(redis: Deps["redis"], what: string, at: number): Promise<void> {
  await redis([["LPUSH", `${K}audit`, JSON.stringify({ at, what })], ["LTRIM", `${K}audit`, 0, 199]]);
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
const fail = (message: string, status = 400) => json({ error: message }, status);

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison, so a wrong guess leaks nothing through timing. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const p = new Uint8Array(x), q = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i] ^ q[i];
  return d === 0;
}

function cookieValue(req: Request): string | null {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{48})`).exec(req.headers.get("cookie") ?? "");
  return m ? m[1] : null;
}

/** A first name only, for showing beside a public question. */
export function publicName(name: string): string {
  return name.split(/\s+/)[0]?.slice(0, 30) || "A member";
}

/** The member's link to the business site, tagged so their referrals are recorded. */
export function referralLink(code: string): string {
  return `https://www.xerxesduane.com/?utm_source=va-${code}`;
}

export function createCommunityHandler(deps: Deps) {
  const now = deps.now ?? Date.now;
  const random = deps.random ?? randomHex;

  async function member(req: Request): Promise<Member | null> {
    const sid = cookieValue(req);
    if (!sid) return null;
    const [email] = await deps.redis([["GET", `${K}sess:${sid}`]]);
    if (typeof email !== "string") return null;
    const [raw] = await deps.redis([["GET", `${K}m:${email}`]]);
    return typeof raw === "string" ? (JSON.parse(raw) as Member) : null;
  }

  async function isOwner(req: Request): Promise<boolean> {
    const secret = deps.ownerSecret;
    const given = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!secret || !given) return false;
    // Generous enough for a busy session of answering, far too few to guess a password.
    if (!(await deps.limit("community-owner", req, 300, 3600))) return false;
    return sameSecret(given, secret);
  }

  async function signIn(req: Request, body: Record<string, unknown>): Promise<Response> {
    const email = text(body.email, 254).toLowerCase();
    const name = text(body.name, 60);
    const lesson = text(body.lesson, 80);
    if (!EMAIL.test(email)) return fail("Enter a valid email address.");
    if (!(await deps.limit("community-signin", req, 5, 3600))) return fail("Too many sign-in emails. Try again in an hour.", 429);
    const token = random(24);
    // A course page or a workshop door page sends its own path so the link returns there.
    const next = typeof body.next === "string" && /^(\/courses(\/[a-z0-9-]{1,40}){0,2}|\/workshops\/attend\/[a-f0-9]{8,32}\?k=[a-f0-9]{8,64})$/.test(body.next) ? body.next : "";
    const back = getLesson(lesson) ? `/lessons/${lesson}` : next || (body.next === "workspace" ? "/workspace" : "/");
    await deps.redis([["SET", `${K}login:${token}`, JSON.stringify({ email, name, back }), "EX", LOGIN_SECONDS]]);
    const origin = new URL(req.url).origin;
    const link = `${origin}/api/community?action=verify&t=${token}`;
    const sent = await deps.send(
      email,
      "Your sign-in link",
      `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#3B2A1D;max-width:520px">
<p>Tap below to open Light Dunes. The link works for 15 minutes.</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#9A5222;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Open Light Dunes</a></p>
<p style="color:#6a6a6a;font-size:13px">If you didn't ask for this, ignore this email.</p>
<p style="font-family:Georgia,serif;font-style:italic;color:#9A5222">Many grains, one dune.</p></div>`,
    );
    if (!sent) return fail("We couldn't send the email. Try again shortly.", 502);
    return json({ sent: true });
  }

  // shortcut: the link stays valid for its 15 minutes rather than being single-use,
  // because mail scanners open links before people do; make it single-use with a confirm step if abuse shows up.
  async function verify(token: string): Promise<Response> {
    if (!/^[a-f0-9]{48}$/.test(token)) return new Response(null, { status: 303, headers: { location: "/?signin=expired" } });
    const [raw] = await deps.redis([["GET", `${K}login:${token}`]]);
    if (typeof raw !== "string") return new Response(null, { status: 303, headers: { location: "/?signin=expired" } });
    const { email, name, back } = JSON.parse(raw) as { email: string; name: string; back: string };
    const [existing] = await deps.redis([["GET", `${K}m:${email}`]]);
    const cmds: Cmd[] = [];
    if (typeof existing !== "string") {
      const code = random(4);
      const m: Member = { email, name: name || email.split("@")[0], code, joined: now() };
      cmds.push(["SET", `${K}m:${email}`, JSON.stringify(m)], ["SET", `${K}code:${code}`, email], ["SADD", `${K}members`, email]);
    }
    const sid = random(24);
    cmds.push(["SET", `${K}sess:${sid}`, email, "EX", SESSION_SECONDS]);
    await deps.redis(cmds);
    return new Response(null, {
      status: 303,
      headers: {
        location: back,
        "set-cookie": `${COOKIE}=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`,
        "cache-control": "no-store",
      },
    });
  }

  // Lessons are the static list, or course lessons ("<course>/<lesson>") stored by api/_courses.ts.
  async function findLesson(slug: string): Promise<{ title: string } | undefined> {
    const fixed = getLesson(slug);
    if (fixed || !/^[a-z0-9-]{1,40}\/[a-z0-9-]{1,40}$/.test(slug)) return fixed;
    const [course, lesson] = slug.split("/");
    const [raw] = await deps.redis([["GET", `${K}course:${course}`]]);
    if (typeof raw !== "string") return undefined;
    const c = JSON.parse(raw) as { published?: boolean; lessons: { id: string; title: string }[] };
    return c.published ? c.lessons.find((l) => l.id === lesson) : undefined;
  }
  const lessonPath = (slug: string) => (slug.includes("/") ? `/courses/${slug}` : `/lessons/${slug}`);

  async function answered(slug: string): Promise<Response> {
    if (!(await findLesson(slug))) return fail("No such lesson.", 404);
    const [ids] = await deps.redis([["LRANGE", `${K}lq:${slug}`, 0, 199]]);
    const list = Array.isArray(ids) ? (ids as string[]) : [];
    if (!list.length) return json({ questions: [] });
    const raws = await deps.redis(list.map((id) => ["GET", `${K}q:${id}`]));
    const questions = raws
      .filter((r): r is string => typeof r === "string")
      .map((r) => JSON.parse(r) as Question)
      .filter((q) => q.status === "answered")
      .map((q) => ({ id: q.id, name: publicName(q.name), text: q.text, answer: q.answer, at: q.at }));
    return json({ questions });
  }

  async function ask(req: Request, body: Record<string, unknown>): Promise<Response> {
    const me = await member(req);
    if (!me) return fail("Sign in to ask a question.", 401);
    const slug = text(body.lesson, 80);
    const q = text(body.text, 1500);
    if (!(await findLesson(slug))) return fail("No such lesson.", 404);
    if (q.length < 10) return fail("Write a little more so I can answer properly.");
    if (!(await deps.limit("community-ask", req, 10, 86400))) return fail("You've asked a lot today. Try again tomorrow.", 429);
    const question: Question = { id: random(8), lesson: slug, email: me.email, name: me.name, text: q, at: now(), status: "pending" };
    await deps.redis([
      ["SET", `${K}q:${question.id}`, JSON.stringify(question)],
      ["SADD", `${K}pending`, question.id],
    ]);
    return json({ received: true });
  }

  async function pending(): Promise<Response> {
    const [ids] = await deps.redis([["SMEMBERS", `${K}pending`]]);
    const list = Array.isArray(ids) ? (ids as string[]) : [];
    const raws = list.length ? await deps.redis(list.map((id) => ["GET", `${K}q:${id}`])) : [];
    const questions = raws
      .filter((r): r is string => typeof r === "string")
      .map((r) => JSON.parse(r) as Question)
      .sort((a, b) => a.at - b.at);
    return json({ questions });
  }

  async function settle(body: Record<string, unknown>, verdict: "answered" | "rejected"): Promise<Response> {
    const id = text(body.id, 32);
    const [raw] = await deps.redis([["GET", `${K}q:${id}`]]);
    if (typeof raw !== "string") return fail("No such question.", 404);
    const q = JSON.parse(raw) as Question;
    if (q.status !== "pending") return fail("Already handled.", 409);
    if (verdict === "answered") {
      const answer = text(body.answer, 5000);
      if (answer.length < 2) return fail("Write an answer first.");
      Object.assign(q, { status: "answered", answer, answeredAt: now() });
      await deps.redis([
        ["SET", `${K}q:${id}`, JSON.stringify(q)],
        ["SREM", `${K}pending`, id],
        ["RPUSH", `${K}lq:${q.lesson}`, id],
      ]);
      const title = (await findLesson(q.lesson))?.title ?? "your lesson";
      await notify(deps.redis, q.email, { kind: "answer", text: `Xerxes answered your question on ${title}`, href: lessonPath(q.lesson) }, random(8), now());
      // Best effort: the answer is already public on the lesson either way.
      await deps.send(
        q.email,
        "Your question has an answer",
        `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a;max-width:520px">
<p>Hi ${esc(publicName(q.name))},</p>
<p>I've answered your question on <a href="https://community.xerxesduane.com${esc(lessonPath(q.lesson))}">${esc(title)}</a>:</p>
<blockquote style="border-left:3px solid #ccc;margin:0;padding-left:12px;color:#444">${esc(q.text)}</blockquote>
<p>${esc(answer).replace(/\n/g, "<br>")}</p>
<p>Xerxes</p></div>`,
      );
    } else {
      q.status = "rejected";
      await deps.redis([["SET", `${K}q:${id}`, JSON.stringify(q)], ["SREM", `${K}pending`, id]]);
    }
    return json({ ok: true });
  }

  async function handler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const action = url.searchParams.get("action") ?? "";
    if (req.method === "GET") {
      if (action === "verify") return verify(url.searchParams.get("t") ?? "");
      if (action === "me") {
        const me = await member(req);
        return json({ member: me && { name: me.name, email: me.email, link: referralLink(me.code) } });
      }
      if (action === "questions") return answered(url.searchParams.get("lesson") ?? "");
      if (action === "pending") return (await isOwner(req)) ? pending() : fail("Not allowed.", 401);
      return fail("Unknown action.", 404);
    }
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    // JSON only: a cross-site form cannot send this content type without a preflight.
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    let body: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 10_000) return fail("Too long.", 413);
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
    if (action === "signin") return signIn(req, body);
    if (action === "signout") {
      const sid = cookieValue(req);
      if (sid) await deps.redis([["DEL", `${K}sess:${sid}`]]);
      return json({ ok: true }, 200, { "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
    }
    if (action === "ask") return ask(req, body);
    if (action === "answer" || action === "reject") {
      if (!(await isOwner(req))) return fail("Not allowed.", 401);
      return settle(body, action === "answer" ? "answered" : "rejected");
    }
    return fail("Unknown action.", 404);
  }

  // The workspace (api/_workspace.ts) reuses the same session and owner checks.
  return Object.assign(handler, { member, isOwner });
}
