// Needs: what a church or ministry is asking for, posted by the owner from the
// admin page. Members see open needs and offer to help; the owner sees who
// offered and follows up outside the app. Keys, under community:v1:
//   needs             list of need ids, newest first
//   need:<id>         JSON Need
//   needhelp:<id>     set of member emails who offered to help
//   pts               the feed's leaderboard (sorted set); closing a need credits HELP_POINTS to each helper
import { K, notify, type Deps, type Member } from "./_community.js";

const HELP_POINTS = 20;

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** Where "someone offered to help" notices are emailed. */
  ownerEmail?: string;
};
/** helped: how many members the owner credited when closing it. */
export type Need = { id: string; title: string; for: string; detail: string; skills: string[]; at: number; closed?: boolean; helped?: number; closedAt?: number };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const OWNER = new Set(["needs-admin", "need-post", "need-close"]);
const ACTIONS = new Set(["needs", "need-offer", ...OWNER]);

export function createNeedActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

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

  async function all(): Promise<Need[]> {
    const [ids] = await redis([["LRANGE", `${K}needs`, 0, -1]]);
    const list = (ids as string[]) ?? [];
    const raws = list.length ? await redis(list.map((id) => ["GET", `${K}need:${id}`])) : [];
    return raws.map((r) => parse<Need>(r)).filter((n): n is Need => n !== null);
  }
  const helpers = async (needs: Need[]) =>
    (needs.length ? await redis(needs.map((n) => ["SMEMBERS", `${K}needhelp:${n.id}`])) : []) as string[][];

  return async function needActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;

    if (OWNER.has(action)) {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "needs-admin") {
        const needs = await all();
        const emails = await helpers(needs);
        const unique = [...new Set(emails.flat())];
        const members = unique.length ? await redis(unique.map((e) => ["GET", `${K}m:${e}`])) : [];
        const names = new Map(unique.map((e, i) => [e, parse<Member>(members[i])?.name ?? e]));
        return json({ items: needs.map((n, i) => ({ ...n, helpers: emails[i].map((email) => ({ email, name: names.get(email) })) })) });
      }
      const b = await body(req);
      if (b instanceof Response) return b;
      if (action === "need-post") {
        const title = text(b.title, 120);
        if (!title) return fail("Give the need a title.");
        const skills = Array.isArray(b.skills) ? b.skills.map((s) => text(s, 30)).filter(Boolean).slice(0, 8) : [];
        const need: Need = { id: random(8), title, for: text(b.for, 120), detail: text(b.detail, 2000), skills, at: now() };
        await redis([["SET", `${K}need:${need.id}`, JSON.stringify(need)], ["LPUSH", `${K}needs`, need.id]]);
        return json({ id: need.id });
      }
      const id = text(b.id, 40);
      const need = parse<Need>((await redis([["GET", `${K}need:${id}`]]))[0]);
      if (!need) return fail("No such need.", 404);
      if (need.closed) return fail("That need is already closed.");
      // The owner credits who actually helped, from those who offered; each gets points and a thank-you.
      const [offered] = await redis([["SMEMBERS", `${K}needhelp:${id}`]]);
      const pool = (offered as string[]) ?? [];
      const helped = Array.isArray(b.helped) ? [...new Set(b.helped.filter((e): e is string => typeof e === "string" && pool.includes(e)))] : [];
      for (const email of helped) {
        await redis([["ZINCRBY", `${K}pts`, HELP_POINTS, email]]);
        await notify(redis, email, { kind: "need", text: `Thank you for helping with "${need.title}"`, href: "/workspace/needs" }, random(8), now());
      }
      // A closed need forgets who offered: the follow-up is over, so the emails are not kept.
      await redis([["SET", `${K}need:${id}`, JSON.stringify({ ...need, closed: true, helped: helped.length, closedAt: now() })], ["DEL", `${K}needhelp:${id}`]]);
      return json({ ok: true });
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (action === "needs") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const list = await all();
      const open = list.filter((n) => !n.closed);
      const emails = await helpers(open);
      // Recently met needs, to show the loop closed; no helper names.
      const met = list.filter((n) => n.closed && n.helped).sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)).slice(0, 5)
        .map(({ id, title, for: f, helped }) => ({ id, title, for: f, helped }));
      // Members see how many offered, never who.
      return json({ items: open.map((n, i) => ({ ...n, helpers: emails[i].length, mine: emails[i].includes(me.email) })), met });
    }

    const b = await body(req);
    if (b instanceof Response) return b;
    const id = text(b.id, 40);
    const need = parse<Need>((await redis([["GET", `${K}need:${id}`]]))[0]);
    if (!need || need.closed) return fail("That need is no longer open.", 404);
    const [had] = await redis([["SISMEMBER", `${K}needhelp:${id}`, me.email]]);
    if (had) {
      await redis([["SREM", `${K}needhelp:${id}`, me.email]]);
      return json({ mine: false });
    }
    // Each offer emails the owner; withdrawing above is never limited.
    if (!(await ctx.limit("community-need-offer", req, 20, 86400))) return fail("You've offered a lot today. Try again tomorrow.", 429);
    await redis([["SADD", `${K}needhelp:${id}`, me.email]]);
    // Best effort: the offer shows in the admin page either way.
    await ctx.send(
      ctx.ownerEmail ?? "hi@xerxesduane.com",
      `Offer to help: ${need.title}`,
      `<p>${esc(me.name)} (${esc(me.email)}) offered to help with "${esc(need.title)}".</p><p>See everyone who offered in the community admin page (/admin).</p>`,
    );
    return json({ mine: true });
  };
}
