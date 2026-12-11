// Member to member: direct messages (with block and report), mentorship requests, and
// welcome buddies for new members. Members are addressed by code, never by email.
// Keys, under community:v1:
//   dm:<a>|<b>          list of JSON {id, from, text, at}, oldest first, the last 200 (a, b: emails, sorted)
//   dmthreads:<email>   JSON { [otherEmail]: lastAt }
//   dmread:<email>      JSON { [otherEmail]: readAt }
//   dmnotified:<email>  JSON { [otherEmail]: at }, so one bell notice per unread stretch
//   dmblock:<email>     set of emails this member blocked
//   dmreports           list of JSON reports, newest first, the newest 100
//   buddyof:<email>     email of the new member's welcome buddy
// Mentor and buddy opt-ins are the `mentor` and `buddy` flags on the member (api/_workspace.ts).
import { K, audit, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
type Message = { id: string; from: string; text: string; at: number };
type DmReport = { id: string; by: { email: string; name: string }; against: { email: string; name: string }; reason: string; messages: { from: string; text: string; at: number }[]; at: number };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const MEMBER = new Set(["dm-threads", "dm", "dm-send", "dm-block", "dm-report", "mentor-ask", "buddy-check"]);
const OWNER = new Set(["dm-reports", "dm-report-dismiss"]);
/** New members get a buddy within this long of joining. */
const NEW_FOR = 14 * 86400_000;

export function createPeopleActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const thread = (a: string, b: string) => `${K}dm:${[a, b].sort().join("|")}`;
  const getMap = async (k: string) => parse<Record<string, number>>((await redis([["GET", k]]))[0]) ?? {};
  const setMap = (k: string, m: Record<string, number>) => redis([["SET", k, JSON.stringify(m)]]);
  async function byCode(code: unknown): Promise<Member | null> {
    const c = str(code);
    if (!/^[a-z0-9]{1,16}$/.test(c)) return null;
    const [email] = await redis([["GET", `${K}code:${c}`]]);
    return typeof email === "string" ? parse<Member>((await redis([["GET", `${K}m:${email}`]]))[0]) : null;
  }
  const who = (m: Member | null) => ({ name: m?.name ?? "A member", code: m?.code ?? "", avatar: m?.avatar ?? 0 });

  async function body(req: Request): Promise<Record<string, unknown> | Response> {
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    try {
      const raw = await req.text();
      if (raw.length > 5_000) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  return async function peopleActions(req: Request, action: string): Promise<Response | null> {
    if (!MEMBER.has(action) && !OWNER.has(action)) return null;

    if (OWNER.has(action)) {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      const list = ((await redis([["LRANGE", `${K}dmreports`, 0, -1]]))[0] as string[]) ?? [];
      if (action === "dm-reports") {
        return json({ items: list.map((r) => { const x = JSON.parse(r) as DmReport; return { id: x.id, by: x.by.name, against: x.against.name, reason: x.reason, messages: x.messages, at: x.at }; }) });
      }
      const b = await body(req);
      if (b instanceof Response) return b;
      const raw = list.find((r) => (JSON.parse(r) as DmReport).id === str(b.id));
      if (!raw) return fail("That report is gone.", 404);
      await redis([["LREM", `${K}dmreports`, 0, raw]]);
      await audit(redis, "Dismissed a report on a direct message", now());
      return json({ ok: true });
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (action === "dm-threads") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const [threads, read, blocked] = await Promise.all([getMap(`${K}dmthreads:${me.email}`), getMap(`${K}dmread:${me.email}`), redis([["SMEMBERS", `${K}dmblock:${me.email}`]]).then((r) => (r[0] as string[]) ?? [])]);
      const others = Object.keys(threads).sort((a, b) => threads[b] - threads[a]);
      if (!others.length) return json({ items: [] });
      const recs = await redis(others.map((e) => ["GET", `${K}m:${e}`]));
      const lasts = await redis(others.map((e) => ["LRANGE", thread(me.email, e), -1, -1]));
      const items = others.map((e, i) => {
        const last = parse<Message>((lasts[i] as string[])[0]);
        return { ...who(parse<Member>(recs[i])), lastAt: threads[e], unread: !!last && last.from !== me.email && last.at > (read[e] ?? 0), blocked: blocked.includes(e) };
      });
      return json({ items });
    }

    if (action === "dm") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const other = await byCode(new URL(req.url).searchParams.get("code"));
      if (!other) return fail("No such member.", 404);
      const [raws, iBlocked] = (await redis([["LRANGE", thread(me.email, other.email), 0, -1], ["SISMEMBER", `${K}dmblock:${me.email}`, other.email]])) as [string[], number];
      const read = await getMap(`${K}dmread:${me.email}`);
      read[other.email] = now();
      await setMap(`${K}dmread:${me.email}`, read);
      return json({ with: { ...who(other), mentor: !!other.mentor }, blocked: !!iBlocked, items: (raws ?? []).map((r) => { const m = JSON.parse(r) as Message; return { id: m.id, mine: m.from === me.email, text: m.text, at: m.at }; }) });
    }

    if (action === "buddy-check") {
      if (req.method !== "POST") return fail("Method not allowed.", 405);
      const [had] = await redis([["GET", `${K}buddyof:${me.email}`]]);
      if (typeof had === "string") return json({ buddy: who(parse<Member>((await redis([["GET", `${K}m:${had}`]]))[0])) });
      if (now() - me.joined > NEW_FOR) return json({ buddy: null });
      // shortcut: scans every member for volunteers; keep a buddies set if membership passes a few thousand.
      const [emails] = await redis([["SMEMBERS", `${K}members`]]);
      const all = ((emails as string[]) ?? []).filter((e) => e !== me.email);
      const recs = all.length ? await redis(all.map((e) => ["GET", `${K}m:${e}`])) : [];
      const volunteers = recs.map((r) => parse<Member>(r)).filter((m): m is Member => !!m?.buddy);
      // No volunteer yet: try again on a later visit.
      if (!volunteers.length) return json({ buddy: null });
      const buddy = volunteers[parseInt(random(2), 16) % volunteers.length];
      await redis([["SET", `${K}buddyof:${me.email}`, buddy.email]]);
      await notify(redis, buddy.email, { kind: "buddy", text: `Say hello to ${me.name}, who just joined. You're their welcome buddy.`, href: `/workspace/messages/${me.code}` }, random(8), now());
      await notify(redis, me.email, { kind: "buddy", text: `${buddy.name} is your welcome buddy. Say hello!`, href: `/workspace/messages/${buddy.code}` }, random(8), now());
      return json({ buddy: who(buddy) });
    }

    const b = await body(req);
    if (b instanceof Response) return b;
    const other = await byCode(b.code);
    if (!other) return fail("No such member.", 404);
    if (other.email === me.email) return fail("That's you.");

    if (action === "dm-block") {
      const on = b.on === true;
      await redis([[on ? "SADD" : "SREM", `${K}dmblock:${me.email}`, other.email]]);
      return json({ blocked: on });
    }

    if (action === "dm-report") {
      const reason = str(b.reason).slice(0, 200);
      const raws = ((await redis([["LRANGE", thread(me.email, other.email), -10, -1]]))[0] as string[]) ?? [];
      // The owner sees the last few messages, with names, to judge the report; reporting also blocks.
      const messages = raws.map((r) => JSON.parse(r) as Message).map((m) => ({ from: m.from === me.email ? me.name : other.name, text: m.text, at: m.at }));
      const r: DmReport = { id: random(8), by: { email: me.email, name: me.name }, against: { email: other.email, name: other.name }, reason, messages, at: now() };
      await redis([["LPUSH", `${K}dmreports`, JSON.stringify(r)], ["LTRIM", `${K}dmreports`, 0, 99], ["SADD", `${K}dmblock:${me.email}`, other.email]]);
      return json({ ok: true, blocked: true });
    }

    if (action === "mentor-ask") {
      if (!other.mentor) return fail("They aren't taking mentoring requests.", 404);
      const message = str(b.message);
      if (!message || message.length > 1000) return fail("Say what you'd like help with, up to 1000 characters.");
      if (!(await ctx.limit("community-mentor-ask", req, 5, 86400))) return fail("You've sent a lot of requests today. Try again tomorrow.", 429);
      await ctx.send(
        other.email,
        `Light Dunes: ${me.name} would like you to mentor them`,
        `<p>${esc(me.name)} (${esc(me.email)}) asked if you'd mentor them:</p><blockquote>${esc(message).replace(/\n/g, "<br>")}</blockquote><p>Reply to them directly at ${esc(me.email)}, or message them in your workspace.</p>`,
      );
      await notify(redis, other.email, { kind: "mentor", text: `${me.name} asked you to mentor them (check your email)`, href: `/workspace/messages/${me.code}` }, random(8), now());
      return json({ ok: true });
    }

    // dm-send
    const text = str(b.text);
    if (!text || text.length > 1000) return fail("Write a message, up to 1000 characters.");
    const [iBlocked, theyBlocked] = (await redis([["SISMEMBER", `${K}dmblock:${me.email}`, other.email], ["SISMEMBER", `${K}dmblock:${other.email}`, me.email]])) as number[];
    if (iBlocked) return fail("You blocked this member. Unblock them to send a message.");
    if (theyBlocked) return fail("You can't message this member.", 403);
    if (!(await ctx.limit("community-dm", req, 100, 86400))) return fail("You've sent a lot of messages today. Try again tomorrow.", 429);
    const m: Message = { id: random(8), from: me.email, text, at: now() };
    const key = thread(me.email, other.email);
    await redis([["RPUSH", key, JSON.stringify(m)], ["LTRIM", key, -200, -1]]);
    const [mine, theirs] = await Promise.all([getMap(`${K}dmthreads:${me.email}`), getMap(`${K}dmthreads:${other.email}`)]);
    mine[other.email] = m.at;
    theirs[me.email] = m.at;
    await Promise.all([setMap(`${K}dmthreads:${me.email}`, mine), setMap(`${K}dmthreads:${other.email}`, theirs)]);
    // One bell notice until they open the conversation again.
    const [read, notified] = await Promise.all([getMap(`${K}dmread:${other.email}`), getMap(`${K}dmnotified:${other.email}`)]);
    if ((notified[me.email] ?? 0) <= (read[me.email] ?? 0)) {
      notified[me.email] = m.at;
      await setMap(`${K}dmnotified:${other.email}`, notified);
      await notify(redis, other.email, { kind: "dm", text: `New message from ${me.name}`, href: `/workspace/messages/${me.code}` }, random(8), m.at);
    }
    return json({ id: m.id });
  };
}
