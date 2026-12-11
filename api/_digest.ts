// The weekly digest email. Members opt in (off by default); the owner sends it from /admin.
// No cron: sending is a deliberate owner action, logged in the audit log.
// Keys, under community:v1:
//   digestopt   set of member emails who want the digest
// Reads (never writes) the events, resources and prayers keys of _events.ts, _resources.ts, _prayer.ts.
import { K, audit, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

const OPT = `${K}digestopt`;
const WEEK = 7 * 86400_000;

export function createDigestActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const { redis } = ctx;

  async function gets<T>(ids: string[], prefix: string): Promise<T[]> {
    if (!ids.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}${prefix}:${id}`]))).map((r) => parse<T>(r)).filter((x): x is T => x !== null);
  }

  /** This week's email body: the next 7 days of events, last 7 days of resources, and a prayer count (no text, no names). */
  async function compose(origin: string): Promise<string> {
    const t = now();
    const [eventIds, resourceIds, prayerIds] = (await redis([["SMEMBERS", `${K}events`], ["LRANGE", `${K}resources`, 0, 99], ["LRANGE", `${K}prayers`, 0, 199]])) as string[][];
    const events = (await gets<{ title: string; at: number; place: string }>(eventIds ?? [], "event")).filter((e) => e.at > t && e.at <= t + WEEK).sort((a, b) => a.at - b.at);
    const resources = (await gets<{ title: string; at: number }>(resourceIds ?? [], "resource")).filter((r) => r.at > t - WEEK);
    const prayers = (await gets<{ at: number }>(prayerIds ?? [], "prayer")).filter((p) => p.at > t - WEEK).length;
    const when = (at: number) => new Date(at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" });
    const list = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
    return [
      `<p>Here's what's happening in Light Dunes this week.</p>`,
      `<h3>Coming up</h3>`,
      events.length ? list(events.map((e) => `${esc(e.title)}: ${when(e.at)}${e.place ? `, ${esc(e.place)}` : ""}`)) : `<p>No events this week.</p>`,
      `<h3>New resources</h3>`,
      resources.length ? list(resources.map((r) => esc(r.title))) : `<p>Nothing new this week.</p>`,
      prayers ? `<p>${prayers} new prayer request${prayers === 1 ? "" : "s"} on the prayer wall.</p>` : "",
      `<p><a href="${origin}/workspace">Open your workspace</a></p>`,
      `<p style="color:#888;font-size:12px">You get this because you turned on the weekly digest. Turn it off on your workspace home page.</p>`,
    ].join("\n");
  }

  return async function digestActions(req: Request, action: string): Promise<Response | null> {
    if (action === "digest") {
      const me = await ctx.member(req);
      if (!me) return fail("Sign in first.", 401);
      if (req.method === "GET") return json({ on: !!(await redis([["SISMEMBER", OPT, me.email]]))[0] });
      if (req.method !== "POST") return fail("Method not allowed.", 405);
      let on: boolean;
      try { on = (JSON.parse(await req.text()) as { on?: unknown }).on === true; } catch { return fail("Send JSON."); }
      await redis([[on ? "SADD" : "SREM", OPT, me.email]]);
      return json({ on });
    }

    if (action === "digest-send") {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (req.method !== "POST") return fail("Method not allowed.", 405);
      const html = await compose(new URL(req.url).origin);
      const emails = ((await redis([["SMEMBERS", OPT]]))[0] as string[]) ?? [];
      // shortcut: one send per member in one request; move to a queue past a few hundred subscribers.
      let sent = 0;
      for (const email of emails) if (await ctx.send(email, "Light Dunes: this week", html)) sent++;
      await audit(redis, `Sent the weekly digest to ${sent} member${sent === 1 ? "" : "s"}`, now());
      return json({ sent });
    }

    return null;
  };
}
