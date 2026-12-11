// Members admin for the owner: everyone with join and last-seen times, suspend/unsuspend, and
// weekly activity counts for /admin. Also the suspension gate: registered first in
// api/community.ts, it refuses a suspended member's posting actions before any module sees them.
// Keys, under community:v1:
//   seen:<email>  ms, the last time the member's notification bell loaded
//   m:<email>.suspended  true while suspended (the member record itself)
import { K, audit, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  ownerEmail?: string;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

const WEEK = 7 * 24 * 3600_000;
const WEEKS = 12;
/** What a suspended member may still send: reading state, private bookmarks, and safety tools. */
const SUSPENDED_OK = new Set([
  "signout", "notifications-read", "event-remind", "prayer-remind-check", "prayer-remind", "buddy-check",
  "save-toggle", "dm-block", "dm-report", "report", "item-report",
]);

export function createAdminActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const { redis } = ctx;

  async function load<T>(ids: string[] | undefined, prefix: string): Promise<T[]> {
    if (!ids?.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}${prefix}${id}`]))).map((r) => parse<T>(r)).filter((x): x is T => x !== null);
  }

  async function membersAdmin(): Promise<Response> {
    const [emails] = (await redis([["SMEMBERS", `${K}members`]])) as string[][];
    const ms = await load<Member>(emails, "m:");
    const seen = ms.length ? await redis(ms.map((m) => ["GET", `${K}seen:${m.email}`])) : [];
    const items = ms
      .map((m, i) => ({ email: m.email, name: m.name, code: m.code, joined: m.joined, seen: seen[i] ? Number(seen[i]) : null, suspended: !!m.suspended }))
      .sort((a, b) => b.joined - a.joined);
    return json({ items });
  }

  async function suspend(req: Request): Promise<Response> {
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(await req.text()) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (ctx.ownerEmail && email === ctx.ownerEmail.toLowerCase()) return fail("The owner's account can't be suspended.");
    const [raw] = await redis([["GET", `${K}m:${email}`]]);
    const m = parse<Member>(raw);
    if (!m) return fail("No member with that email.", 404);
    const on = b.on === true;
    const next: Member = { ...m };
    if (on) next.suspended = true; else delete next.suspended;
    await redis([["SET", `${K}m:${email}`, JSON.stringify(next)]]);
    await audit(redis, `${on ? "Suspended" : "Unsuspended"} ${m.name}`, now());
    return json({ suspended: on });
  }

  async function activity(): Promise<Response> {
    const end = now();
    const start = end - WEEKS * WEEK;
    const weeks = Array.from({ length: WEEKS }, (_, i) => ({ from: start + i * WEEK, members: 0, posts: 0, rsvps: 0, prayers: 0 }));
    const slot = (at: number) => (at >= start && at <= end ? Math.min(WEEKS - 1, Math.floor((at - start) / WEEK)) : -1);
    // shortcut: reads every record in one request; keep weekly counters if these lists pass a few thousand.
    const [emails, feed, prayers, events] = (await redis([
      ["SMEMBERS", `${K}members`], ["LRANGE", `${K}feed`, 0, -1], ["LRANGE", `${K}prayers`, 0, -1], ["SMEMBERS", `${K}events`],
    ])) as string[][];
    const [ms, ps, prs, es] = await Promise.all([
      load<{ joined: number }>(emails, "m:"), load<{ at: number }>(feed, "p:"),
      load<{ at: number }>(prayers, "prayer:"), load<{ id: string; at: number }>(events, "event:"),
    ]);
    for (const m of ms) { const i = slot(m.joined); if (i >= 0) weeks[i].members++; }
    for (const p of ps) { const i = slot(p.at); if (i >= 0) weeks[i].posts++; }
    for (const p of prs) { const i = slot(p.at); if (i >= 0) weeks[i].prayers++; }
    // RSVPs carry no time of their own, so they count in the week of the event.
    const inWindow = es.filter((e) => slot(e.at) >= 0);
    const sizes = inWindow.length ? await redis(inWindow.map((e) => ["SCARD", `${K}going:${e.id}`])) : [];
    inWindow.forEach((e, n) => { weeks[slot(e.at)].rsvps += Number(sizes[n]) || 0; });
    return json({ weeks });
  }

  return async function adminActions(req: Request, action: string): Promise<Response | null> {
    const isGet = req.method === "GET";
    if (action === "members-admin" || action === "activity" || action === "member-suspend") {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "member-suspend") return req.method === "POST" ? suspend(req) : fail("Method not allowed.", 405);
      if (!isGet) return fail("Method not allowed.", 405);
      return action === "activity" ? activity() : membersAdmin();
    }
    // Last seen: the bell loads on every workspace page.
    if (isGet && action === "notifications") {
      const me = await ctx.member(req);
      if (me) await redis([["SET", `${K}seen:${me.email}`, now()]]);
      return null;
    }
    if (req.method === "POST" && !SUSPENDED_OK.has(action)) {
      const me = await ctx.member(req);
      if (me?.suspended) return fail("Your account is suspended. You can still read, but not post.", 403);
    }
    return null;
  };
}
