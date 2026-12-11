// Public sessions anyone can join one by one (/workshops/calendar), with a seat limit and RSVP, a waitlist,
// a self-cancel link and a reminder the day before; door check-in, certificates, feedback, repeats and a waitlist leave link.
// Spec: docs/superpowers/specs/2026-12-06-workshops-3-design.md, -4-design.md, -5-design.md
// Keys, under community:v1:
//   psess            JSON Session[]
//   psrsvp:<id>      set of emails who have a seat;  psrsvpl:<id>  list of JSON Rsvp
//   pswait:<id>      list of JSON { name, email, at } waiting for a seat
//   pscancel:<token> "<id>|<email>" for a cancel link
//   psleave:<token>  "<id>|<email>" to leave the waitlist;  psfb:<token>  "<id>|<email>" for the feedback form
//   pspresent:<id>   set of emails checked in at the door;  pscert:<id>  set of emails given a certificate
//   psfbl:<id>       list of JSON { rating, comment, at }
//   mailtext         JSON { reminder, feedback, waitlist }: the owner's own opening paragraph for those emails (batch 6)
// Spec (batch 6): docs/superpowers/specs/2026-12-06-workshops-6-design.md
import { K, type Deps } from "./_community.js";
import { mailWrap } from "./_bookings.js";

type Ctx = Deps & { isOwner: (req: Request) => Promise<boolean> };
/** link (an online meeting link) is only sent by email, never shown publicly. */
type Session = {
  id: string; title: string; when: number; place: string; link: string; seats: number; detail: string; published: boolean; reminded?: true;
  /** The door check-in key (/workshops/calendar?door=<id>&k=<door>); fbSent once the feedback emails went out. */
  door?: string; fbSent?: true;
  /** A recording of an online session, emailed once to people who checked in (batch 6). */
  recording?: string;
};
type Rsvp = { name: string; email: string; at: number; token?: string };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const whenText = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Dubai", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) + " (UAE time)";

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const allSessions = async (redis: Deps["redis"]) => parse<Session[]>((await redis([["GET", `${K}psess`]]))[0]) ?? [];

/** The emails whose opening paragraph the owner can rewrite, with the built-in wording. */
export const MAIL_TEXTS = {
  reminder: "A reminder that {title} is coming up.",
  feedback: "Thank you for coming to {title}.",
  waitlist: "You're on the waitlist for {title}. If a seat opens up, it's yours and we'll email you.",
} as const;
export type MailKey = keyof typeof MAIL_TEXTS;
/** The owner's paragraph for an email, escaped, with {name} and {title} filled in; null keeps the built-in wording. */
export async function mailText(redis: Deps["redis"], key: MailKey, vars: { name: string; title: string }): Promise<string | null> {
  const t = (parse<Partial<Record<MailKey, string>>>((await redis([["GET", `${K}mailtext`]]))[0]) ?? {})[key];
  if (!t) return null;
  return `<p>${esc(t).replace(/\{name\}/g, esc(vars.name)).replace(/\{title\}/g, `<strong>${esc(vars.title)}</strong>`).replace(/\n/g, "<br>")}</p>`;
}

/**
 * Emails with 2 or more no-shows: they had a seat at a past session where anyone checked in, and didn't.
 * Sessions nobody checked in at don't count (the door code may not have been used).
 */
export async function noShows(redis: Deps["redis"], ss: { id: string; when: number }[], at: number): Promise<Map<string, number>> {
  const past = ss.filter((s) => s.when < at);
  const rows = past.length ? ((await redis(past.flatMap((s) => [["SMEMBERS", `${K}psrsvp:${s.id}`], ["SMEMBERS", `${K}pspresent:${s.id}`]]))) as string[][]) : [];
  const n = new Map<string, number>();
  past.forEach((_, i) => {
    const present = rows[i * 2 + 1] ?? [];
    if (!present.length) return;
    for (const e of rows[i * 2] ?? []) if (!present.includes(e)) n.set(e, (n.get(e) ?? 0) + 1);
  });
  return n;
}

/** The details block every session email shares. */
const details = (s: Session) => `<p>${esc(whenText(s.when))}${s.place ? `<br>${esc(s.place)}` : ""}</p>
${s.link ? `<p>Join online: <a href="${esc(s.link)}">${esc(s.link)}</a></p>` : ""}
${s.detail ? `<p>${esc(s.detail).replace(/\n/g, "<br>")}</p>` : ""}`;

/** Saves a seat and emails it with a cancel link. Used by RSVP and when a waiting person moves up. */
async function giveSeat(ctx: Deps, s: Session, name: string, email: string, origin: string, intro: string) {
  const now = (ctx.now ?? Date.now)();
  const token = (ctx.random ?? randomHex)(16);
  const keep = Math.max(3600, Math.ceil((s.when - now) / 1000) + 86_400);
  await ctx.redis([
    ["SADD", `${K}psrsvp:${s.id}`, email], ["RPUSH", `${K}psrsvpl:${s.id}`, JSON.stringify({ name, email, at: now, token } satisfies Rsvp)],
    ["SET", `${K}pscancel:${token}`, `${s.id}|${email}`, "EX", keep],
  ]);
  await ctx.send(email, `You're in: ${s.title}`, mailWrap(`
<p>Hi ${esc(name)},</p>
<p>${intro} <strong>${esc(s.title)}</strong>.</p>
${details(s)}
<p>Can't come any more? <a href="${esc(`${origin}/workshops/calendar?cancel=${token}`)}">Give your seat to someone else</a>.</p>`));
}

/** Reminders the day before (within 24 hours), and the feedback email 2 hours after, once each per session. Run by workshop-tick. */
export async function sessionTick(ctx: Deps, origin: string): Promise<number> {
  const now = (ctx.now ?? Date.now)();
  const random = ctx.random ?? randomHex;
  const ss = await allSessions(ctx.redis);
  let sent = 0;
  for (const s of ss) {
    if (s.fbSent || !s.published || s.when + 2 * HOUR > now || s.when + 7 * DAY < now) continue;
    s.fbSent = true;
    const [raw, present] = (await ctx.redis([["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1], ["SMEMBERS", `${K}pspresent:${s.id}`]])) as string[][];
    const seats = (raw ?? []).map((x) => JSON.parse(x) as Rsvp);
    // Only people who checked in, if anyone did; otherwise everyone with a seat.
    const people = present?.length ? seats.filter((r) => present.includes(r.email)) : seats;
    for (const r of people) {
      const t = random(16);
      await ctx.redis([["SET", `${K}psfb:${t}`, `${s.id}|${r.email}`, "EX", 14 * 86_400]]);
      const own = await mailText(ctx.redis, "feedback", { name: r.name, title: s.title });
      await ctx.send(r.email, `How was "${s.title}"?`, mailWrap(`<p>Hi ${esc(r.name)},</p>${own ?? `<p>Thank you for coming to <strong>${esc(s.title)}</strong>.</p>`}
<p>Two quick questions help us make the next one better: <a href="${esc(`${origin}/workshops/calendar?feedback=${t}`)}">rate the session</a>.</p>`));
      sent++;
    }
  }
  for (const s of ss) {
    if (s.reminded || !s.published || s.when <= now || s.when - now > 24 * HOUR) continue;
    s.reminded = true;
    const [raw] = (await ctx.redis([["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1]])) as string[][];
    for (const r of (raw ?? []).map((x) => JSON.parse(x) as Rsvp)) {
      const own = await mailText(ctx.redis, "reminder", { name: r.name, title: s.title });
      await ctx.send(r.email, `Tomorrow: ${s.title}`, mailWrap(`<p>Hi ${esc(r.name)},</p>${own ?? `<p>A reminder that <strong>${esc(s.title)}</strong> is coming up.</p>`}${details(s)}
${r.token ? `<p>Can't come? <a href="${esc(`${origin}/workshops/calendar?cancel=${r.token}`)}">Give your seat to someone else</a>.</p>` : ""}`));
      sent++;
    }
  }
  if (ss.some((s) => s.reminded || s.fbSent)) await ctx.redis([["SET", `${K}psess`, JSON.stringify(ss)]]);
  return sent;
}

const ACTIONS = new Set([
  "psessions", "psession-save", "psession-delete", "psession-rsvp", "psession-rsvps", "psession-cancel",
  "psession-door", "psession-checkin", "psession-certs", "psession-feedback", "psession-leave", "psession-recording",
]);
const OWNER = new Set(["psession-save", "psession-delete", "psession-rsvps", "psession-certs", "psession-recording"]);

export function createSessionActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const all = () => allSessions(redis);
  const counts = async (ss: Session[]) => (ss.length ? (await redis(ss.map((s) => ["SCARD", `${K}psrsvp:${s.id}`]))).map((n) => Number(n) || 0) : []);
  async function byToken(t: string): Promise<{ s: Session; email: string } | null> {
    return byKey("pscancel", t);
  }
  /** A "<id>|<email>" token (cancel, leave, feedback) and its session. */
  async function byKey(prefix: string, t: string): Promise<{ s: Session; email: string } | null> {
    const [v] = /^[a-f0-9]{16,64}$/.test(t) ? await redis([["GET", `${K}${prefix}:${t}`]]) : [null];
    if (typeof v !== "string") return null;
    const [id, email] = v.split("|");
    const s = (await all()).find((x) => x.id === id);
    return s ? { s, email } : null;
  }

  return async function sessionActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (OWNER.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (action === "psession-rsvps") {
        const id = url.searchParams.get("id") ?? "";
        const [raw, wait] = (await redis([["LRANGE", `${K}psrsvpl:${id}`, 0, -1], ["LRANGE", `${K}pswait:${id}`, 0, -1]])) as string[][];
        const strip = (x: string) => { const { name, email, at } = JSON.parse(x) as Rsvp; return { name, email, at }; };
        const [present, fbs] = (await redis([["SMEMBERS", `${K}pspresent:${id}`], ["LRANGE", `${K}psfbl:${id}`, 0, -1]])) as string[][];
        const fb = (fbs ?? []).map((x) => JSON.parse(x) as { rating: number; comment: string });
        return json({
          items: (raw ?? []).map(strip), waiting: (wait ?? []).map(strip), present: present ?? [],
          feedback: { count: fb.length, average: fb.length ? Math.round((fb.reduce((n, x) => n + x.rating, 0) / fb.length) * 10) / 10 : null, comments: fb.map((x) => x.comment).filter(Boolean) },
        });
      }
      if (action === "psession-door") {
        const s = (await all()).find((x) => x.id === url.searchParams.get("id"));
        if (!s?.door || s.door !== url.searchParams.get("k")) return fail("This check-in code doesn't work.", 404);
        return json({ title: s.title, when: s.when });
      }
      if (action === "psession-feedback") {
        const hit = await byKey("psfb", url.searchParams.get("t") ?? "");
        return hit ? json({ title: hit.s.title }) : fail("This link has been used or has expired.", 404);
      }
      if (action === "psession-leave") {
        const hit = await byKey("psleave", url.searchParams.get("t") ?? "");
        if (!hit) return fail("You're no longer on this waitlist.", 404);
        const [wait] = (await redis([["LRANGE", `${K}pswait:${hit.s.id}`, 0, -1]])) as string[][];
        const place = (wait ?? []).findIndex((x) => (JSON.parse(x) as Rsvp).email === hit.email) + 1;
        return place ? json({ title: hit.s.title, when: hit.s.when, place }) : fail("You're no longer on this waitlist.", 404);
      }
      if (action === "psession-cancel") {
        const hit = await byToken(url.searchParams.get("t") ?? "");
        return hit ? json({ title: hit.s.title, when: hit.s.when }) : fail("This link has been used or the session is over.", 404);
      }
      if (action !== "psessions") return fail("Method not allowed.", 405);
      const ss = (await all()).sort((a, b) => a.when - b.when);
      if (req.headers.has("authorization") && (await ctx.isOwner(req))) {
        const n = await counts(ss);
        return json({ items: ss.map((s, i) => ({ ...s, taken: n[i] })) });
      }
      const open = ss.filter((s) => s.published && s.when > now());
      const n = await counts(open);
      return json({ items: open.map((s, i) => ({ id: s.id, title: s.title, when: s.when, place: s.place, online: !!s.link, detail: s.detail, seatsLeft: Math.max(0, s.seats - n[i]) })) });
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
    const ss = await all();

    if (action === "psession-save") {
      const when = Number(b.when);
      const title = str(b.title, 100);
      if (title.length < 2) return fail("Give the session a title.");
      if (!Number.isFinite(when) || when < 1e12) return fail("Pick the date and time.");
      const link = str(b.link, 500);
      if (link && !/^https:\/\/\S+$/.test(link)) return fail("The online link must start with https://.");
      const prev = ss.find((s) => s.id === str(b.id, 32));
      const base = { title, place: str(b.place, 200), link, seats: Math.min(1000, Math.max(1, Math.round(Number(b.seats) || 20))), detail: str(b.detail, 1000), published: b.published === true };
      if (prev) {
        const s: Session = { ...base, id: prev.id, when, door: prev.door ?? random(8), ...(prev.recording ? { recording: prev.recording } : {}) };
        // A moved date gets a fresh reminder and feedback round.
        if (prev.when === when) { if (prev.reminded) s.reminded = true; if (prev.fbSent) s.fbSent = true; }
        await redis([["SET", `${K}psess`, JSON.stringify([...ss.filter((x) => x.id !== prev.id), s].slice(-100))]]);
        return json(s);
      }
      // A new session can repeat weekly: "every Tuesday for 6 weeks" saves 6 sessions.
      const repeat = Math.min(12, Math.max(1, Math.round(Number(b.repeat) || 1)));
      const made: Session[] = Array.from({ length: repeat }, (_, i) => ({ ...base, id: random(4), when: when + i * 7 * DAY, door: random(8) }));
      await redis([["SET", `${K}psess`, JSON.stringify([...ss, ...made].slice(-100))]]);
      return json(made.length === 1 ? made[0] : { ...made[0], made: made.length });
    }

    if (action === "psession-delete") {
      const id = str(b.id, 32);
      await redis([
        ["SET", `${K}psess`, JSON.stringify(ss.filter((x) => x.id !== id))], ["DEL", `${K}psrsvp:${id}`], ["DEL", `${K}psrsvpl:${id}`], ["DEL", `${K}pswait:${id}`],
        ["DEL", `${K}pspresent:${id}`], ["DEL", `${K}psfbl:${id}`], ["DEL", `${K}pscert:${id}`],
      ]);
      return json({ ok: true });
    }

    if (action === "psession-cancel") {
      const t = str(b.t, 64);
      const hit = await byToken(t);
      if (!hit) return fail("This link has been used or the session is over.", 404);
      const { s, email } = hit;
      const [raw] = (await redis([["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1]])) as string[][];
      const keep = (raw ?? []).filter((x) => (JSON.parse(x) as Rsvp).email !== email);
      await redis([["DEL", `${K}pscancel:${t}`], ["SREM", `${K}psrsvp:${s.id}`, email], ["DEL", `${K}psrsvpl:${s.id}`], ...(keep.length ? [["RPUSH", `${K}psrsvpl:${s.id}`, ...keep]] : [])]);
      // The seat goes to the first person waiting who doesn't already have one.
      // People with 2+ no-shows are passed over while anyone else is waiting (batch 6).
      if (s.when > now()) {
        const [wait, seated] = (await redis([["LRANGE", `${K}pswait:${s.id}`, 0, -1], ["SMEMBERS", `${K}psrsvp:${s.id}`]])) as string[][];
        const list = (wait ?? []).map((x) => JSON.parse(x) as Rsvp).filter((w) => !(seated ?? []).includes(w.email));
        const missed = list.length > 1 ? await noShows(redis, ss, now()) : new Map<string, number>();
        const w = list.find((x) => (missed.get(x.email) ?? 0) < 2) ?? list[0];
        if (w) {
          const keep = list.filter((x) => x !== w).map((x) => JSON.stringify(x));
          await redis([["DEL", `${K}pswait:${s.id}`], ...(keep.length ? [["RPUSH", `${K}pswait:${s.id}`, ...keep]] : [])]);
          await giveSeat(ctx, s, w.name, w.email, url.origin, "A seat opened up, and it's yours:");
        }
      }
      return json({ ok: true });
    }

    if (action === "psession-checkin") {
      const s = ss.find((x) => x.id === str(b.id, 32));
      if (!s?.door || s.door !== str(b.k, 32)) return fail("This check-in code doesn't work.", 404);
      const email = str(b.email, 254).toLowerCase();
      if (!(await ctx.limit("community-psession-checkin", req, 30, 3600))) return fail("Too many tries. Try again in an hour.", 429);
      const [raw] = (await redis([["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1]])) as string[][];
      const r = (raw ?? []).map((x) => JSON.parse(x) as Rsvp).find((x) => x.email === email);
      if (!r) return fail("We can't find a seat under that email. Check the spelling, or ask the trainer.", 404);
      await redis([["SADD", `${K}pspresent:${s.id}`, email]]);
      return json({ ok: true, name: r.name });
    }

    if (action === "psession-recording") {
      const s = ss.find((x) => x.id === str(b.id, 32));
      if (!s) return fail("No such session.", 404);
      if (s.recording) return fail("The recording has already gone out for this session.", 409);
      const link = str(b.url, 500);
      if (!/^https:\/\/\S+$/.test(link)) return fail("The recording link must start with https://.");
      const [present, raw] = (await redis([["SMEMBERS", `${K}pspresent:${s.id}`], ["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1]])) as string[][];
      if (!present?.length) return fail("Nobody checked in at this session, so there's no one to send it to.");
      s.recording = link;
      await redis([["SET", `${K}psess`, JSON.stringify(ss)]]);
      const names = new Map((raw ?? []).map((x) => { const r = JSON.parse(x) as Rsvp; return [r.email, r.name] as const; }));
      for (const email of present) {
        await ctx.send(email, `The recording: ${s.title}`, mailWrap(`<p>Hi ${esc(names.get(email) ?? "there")},</p><p>Thank you for coming to <strong>${esc(s.title)}</strong>. Here is the recording to watch again or share with your team:</p>
<p><a href="${esc(link)}">${esc(link)}</a></p>`));
      }
      return json({ sent: present.length });
    }

    if (action === "psession-certs") {
      const s = ss.find((x) => x.id === str(b.id, 32));
      if (!s) return fail("No such session.", 404);
      const [present, raw] = (await redis([["SMEMBERS", `${K}pspresent:${s.id}`], ["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1]])) as string[][];
      const names = new Map((raw ?? []).map((x) => { const r = JSON.parse(x) as Rsvp; return [r.email, r.name] as const; }));
      let issued = 0;
      for (const email of present ?? []) {
        const [fresh] = await redis([["SADD", `${K}pscert:${s.id}`, email]]);
        if (!fresh) continue;
        const id = random(8);
        const name = names.get(email) ?? "A participant";
        await redis([["SET", `${K}cert:${id}`, JSON.stringify({ name, course: s.title, slug: "", at: s.when, kind: "session" })]]);
        await ctx.send(email, `Your certificate: ${s.title}`, mailWrap(`<p>Hi ${esc(name)},</p><p>Thank you for coming to <strong>${esc(s.title)}</strong>.</p>
<p><a href="${esc(`${url.origin}/certificate/${id}`)}">Your certificate</a> is ready to download or share.</p>`));
        issued++;
      }
      return json({ issued });
    }

    if (action === "psession-feedback") {
      const t = str(b.t, 64);
      const hit = await byKey("psfb", t);
      if (!hit) return fail("This link has been used or has expired.", 404);
      const rating = Math.min(5, Math.max(1, Math.round(Number(b.rating) || 0)));
      if (!Number(b.rating)) return fail("Pick a rating from 1 to 5.");
      await redis([["DEL", `${K}psfb:${t}`], ["RPUSH", `${K}psfbl:${hit.s.id}`, JSON.stringify({ rating, comment: str(b.comment, 1000), at: now() })]]);
      return json({ ok: true });
    }

    if (action === "psession-leave") {
      const t = str(b.t, 64);
      const hit = await byKey("psleave", t);
      if (!hit) return fail("You're no longer on this waitlist.", 404);
      const [wait] = (await redis([["LRANGE", `${K}pswait:${hit.s.id}`, 0, -1]])) as string[][];
      const keep = (wait ?? []).filter((x) => (JSON.parse(x) as Rsvp).email !== hit.email);
      await redis([["DEL", `${K}psleave:${t}`], ["DEL", `${K}pswait:${hit.s.id}`], ...(keep.length ? [["RPUSH", `${K}pswait:${hit.s.id}`, ...keep]] : [])]);
      return json({ ok: true });
    }

    // psession-rsvp
    if (str(b.website, 200)) return json({ ok: true });
    const s = ss.find((x) => x.id === str(b.id, 32) && x.published && x.when > now());
    if (!s) return fail("This session isn't open for sign-up.", 404);
    const name = str(b.name, 80);
    const email = str(b.email, 254).toLowerCase();
    if (name.length < 2) return fail("Tell us your name.");
    if (!EMAIL.test(email)) return fail("Enter a valid email address.");
    if (!(await ctx.limit("community-psession-rsvp", req, 10, 3600))) return fail("Too many tries. Try again in an hour.", 429);
    const [taken, has, waiting] = await redis([["SCARD", `${K}psrsvp:${s.id}`], ["SISMEMBER", `${K}psrsvp:${s.id}`, email], ["LRANGE", `${K}pswait:${s.id}`, 0, -1]]);
    if (has) return json({ ok: true, already: true });
    // shortcut: count-then-add can let one extra person in under a race; fine for small sessions.
    if (Number(taken) >= s.seats) {
      if (b.waitlist !== true) return fail("Sorry, this session is full.", 409);
      const list = (waiting as string[]).map((x) => JSON.parse(x) as Rsvp);
      const at = list.findIndex((x) => x.email === email);
      if (at >= 0) return json({ ok: true, waitlisted: true, place: at + 1 });
      const t = random(16);
      await redis([
        ["RPUSH", `${K}pswait:${s.id}`, JSON.stringify({ name, email, at: now() })],
        ["SET", `${K}psleave:${t}`, `${s.id}|${email}`, "EX", Math.max(3600, Math.ceil((s.when - now()) / 1000) + 86_400)],
      ]);
      const place = list.length + 1;
      const own = await mailText(redis, "waitlist", { name, title: s.title });
      await ctx.send(email, `You're on the waitlist: ${s.title}`, mailWrap(`<p>Hi ${esc(name)},</p>
${own ? `${own}<p>You're number ${place} (${esc(whenText(s.when))}).</p>` : `<p>You're number ${place} on the waitlist for <strong>${esc(s.title)}</strong> (${esc(whenText(s.when))}). If a seat opens up, it's yours and we'll email you.</p>`}
<p>Changed your plans? <a href="${esc(`${url.origin}/workshops/calendar?leave=${t}`)}">Leave the waitlist</a>.</p>`));
      return json({ ok: true, waitlisted: true, place });
    }
    await giveSeat(ctx, s, name, email, url.origin, "Your seat is saved for");
    return json({ ok: true });
  };
}
