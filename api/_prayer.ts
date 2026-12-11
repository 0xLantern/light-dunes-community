// Prayer wall: members post requests, named or as "A member", and others tap
// "Praying" (docs/superpowers/specs/2026-12-06-prayer-design.md). Signed-in only.
// Keys, under community:v1:
//   prayers         list of ids, newest first, the newest 100
//   prayer:<id>     JSON Prayer
//   praying:<id>    set of member emails praying
//   prayednotice:<id> set of emails whose praying already rang the poster's bell
//   enc:<id>        list of JSON encouragements, newest first, the newest 50
//   premind:<email> JSON { [prayerId]: dueAt }, the member's "remind me tomorrow" list
//   partnerwait     list of member emails waiting for a prayer partner
//   partner:<email> JSON { email, until }, the member's current partner for a month
import { K, audit, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** The owner's own member account: may delete any request. */
  ownerEmail?: string;
};
export type Prayer = {
  id: string; text: string; anon: boolean; by: { email: string; name: string }; at: number;
  /** The poster marked it answered; told is set once those praying have heard. */
  answered?: boolean; told?: boolean;
  /** A short testimony the poster adds when marking it answered. */
  note?: string;
};
type Encouragement = { id: string; by: { email: string; name: string }; text: string; at: number };

const KEEP = 100;
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ACTIONS = new Set(["prayers", "prayer-add", "prayer-praying", "prayer-delete", "prayer-answered", "prayer-encourage", "prayer-remind", "prayer-remind-check", "prayer-partner"]);
const DAY = 86400_000;
const MONTH = 30 * DAY;

export function createPrayerActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const owner = ctx.ownerEmail?.trim().toLowerCase();
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
  const key = (id: string) => `${K}prayer:${id}`;
  const prayingKey = (id: string) => `${K}praying:${id}`;
  const noticeKey = (id: string) => `${K}prayednotice:${id}`;
  const encKey = (id: string) => `${K}enc:${id}`;
  const remindKey = (email: string) => `${K}premind:${email}`;
  const partnerKey = (email: string) => `${K}partner:${email}`;
  const reminders = async (email: string) => parse<Record<string, number>>((await redis([["GET", remindKey(email)]]))[0]) ?? {};
  /** The member's partner while the month lasts; an ended one is cleared. */
  async function partnerOf(email: string): Promise<{ email: string; until: number } | null> {
    const p = parse<{ email: string; until: number }>((await redis([["GET", partnerKey(email)]]))[0]);
    if (p && p.until <= now()) { await redis([["DEL", partnerKey(email)]]); return null; }
    return p;
  }
  const forget = (id: string) => [["DEL", key(id)], ["DEL", prayingKey(id)], ["DEL", noticeKey(id)], ["DEL", encKey(id)]];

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

  return async function prayerActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    const isOwner = !!owner && me.email.trim().toLowerCase() === owner;

    if (action === "prayers") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const [ids] = await redis([["LRANGE", `${K}prayers`, 0, KEEP - 1]]);
      const list = (ids as string[]) ?? [];
      const raws = list.length ? await redis(list.map((id) => ["GET", key(id)])) : [];
      const all = raws.map((r) => parse<Prayer>(r)).filter((p): p is Prayer => p !== null);
      const sets = (all.length ? await redis(all.map((p) => ["SMEMBERS", prayingKey(p.id)])) : []) as string[][];
      const encs = (all.length ? await redis(all.map((p) => ["LRANGE", encKey(p.id), 0, -1])) : []) as string[][];
      const due = await reminders(me.email);
      // The poster's email stays here; an anonymous request sends no name either.
      const items = all.map(({ by, anon, answered, told: _told, note, ...p }, i) => ({
        ...p,
        by: anon ? null : by.name,
        answered: answered === true,
        note: answered ? note ?? "" : "",
        // Stored newest first; shown oldest first, by name only.
        encouragements: encs[i].map((r) => JSON.parse(r) as Encouragement).reverse()
          .map((e) => ({ id: e.id, by: e.by.name, text: e.text, at: e.at, mine: e.by.email === me.email })),
        canAnswer: by.email === me.email,
        praying: sets[i].length,
        mine: sets[i].includes(me.email),
        canDelete: by.email === me.email || isOwner,
        reminder: p.id in due,
      }));
      return json({ items });
    }

    if (action === "prayer-partner" && req.method === "GET") {
      const p = await partnerOf(me.email);
      if (p) {
        const m = parse<Member>((await redis([["GET", `${K}m:${p.email}`]]))[0]);
        return json({ status: "paired", partner: { name: m?.name ?? "A member", code: m?.code ?? "" }, until: p.until });
      }
      const [queue] = await redis([["LRANGE", `${K}partnerwait`, 0, -1]]);
      return json({ status: ((queue as string[]) ?? []).includes(me.email) ? "waiting" : "none" });
    }

    const b = await body(req);
    if (b instanceof Response) return b;

    if (action === "prayer-remind-check") {
      // No cron: the bell asks on load, like event reminders.
      const due = await reminders(me.email);
      const t = now();
      const ready = Object.entries(due).filter(([, at]) => at <= t);
      if (!ready.length) return json({ ok: true });
      for (const [pid] of ready) {
        delete due[pid];
        await notify(redis, me.email, { kind: "prayer", text: "Reminder: a request you wanted to pray for today", href: "/workspace/prayer" }, random(8), t);
      }
      await redis([["SET", remindKey(me.email), JSON.stringify(due)]]);
      return json({ ok: true });
    }

    if (action === "prayer-partner") {
      const mine = await partnerOf(me.email);
      if (b.on !== true) {
        await redis([["LREM", `${K}partnerwait`, 0, me.email]]);
        if (mine) {
          await redis([["DEL", partnerKey(me.email)], ["DEL", partnerKey(mine.email)]]);
          await notify(redis, mine.email, { kind: "prayer", text: "Your prayer partnership has ended", href: "/workspace/prayer" }, random(8), now());
        }
        return json({ status: "none" });
      }
      if (mine) return json({ status: "paired" });
      const queue = (((await redis([["LRANGE", `${K}partnerwait`, 0, -1]]))[0] as string[]) ?? []);
      if (queue.includes(me.email)) return json({ status: "waiting" });
      const other = queue[0];
      if (!other) {
        await redis([["RPUSH", `${K}partnerwait`, me.email]]);
        return json({ status: "waiting" });
      }
      const until = now() + MONTH;
      const [mo] = await redis([["GET", `${K}m:${other}`]]);
      const otherName = parse<Member>(mo)?.name ?? "A member";
      await redis([["LREM", `${K}partnerwait`, 0, other], ["SET", partnerKey(me.email), JSON.stringify({ email: other, until })], ["SET", partnerKey(other), JSON.stringify({ email: me.email, until })]]);
      await notify(redis, other, { kind: "prayer", text: `You have a prayer partner for this month: ${me.name}`, href: "/workspace/prayer" }, random(8), now());
      await notify(redis, me.email, { kind: "prayer", text: `You have a prayer partner for this month: ${otherName}`, href: "/workspace/prayer" }, random(8), now());
      return json({ status: "paired" });
    }

    if (action === "prayer-add") {
      const text = str(b.text);
      if (!text || text.length > 500) return fail("Write your request, up to 500 characters.");
      if (!(await ctx.limit("community-prayer-add", req, 5, 86400))) return fail("You've posted a lot today. Try again tomorrow.", 429);
      const p: Prayer = { id: random(8), text, anon: b.anon === true, by: { email: me.email, name: me.name }, at: now() };
      await redis([["SET", key(p.id), JSON.stringify(p)], ["LPUSH", `${K}prayers`, p.id]]);
      // Older requests fall off the wall, and their records go with them.
      const [old] = await redis([["LRANGE", `${K}prayers`, KEEP, -1]]);
      const gone = (old as string[]) ?? [];
      if (gone.length) await redis([["LTRIM", `${K}prayers`, 0, KEEP - 1], ...gone.flatMap(forget)]);
      return json({ id: p.id });
    }

    const id = str(b.id).slice(0, 40);
    const p = parse<Prayer>((await redis([["GET", key(id)]]))[0]);
    if (!p) return fail("That request is gone.", 404);

    if (action === "prayer-delete") {
      if (p.by.email !== me.email && !isOwner) return fail("Only the person who posted it can delete it.", 403);
      await redis([["LREM", `${K}prayers`, 0, id], ...forget(id)]);
      if (p.by.email !== me.email) await audit(redis, "Deleted a prayer request", now());
      return json({ ok: true });
    }

    if (action === "prayer-answered") {
      if (p.by.email !== me.email) return fail("Only the person who posted it can mark it answered.", 403);
      const answered = !p.answered;
      const note = answered ? str(b.note) : "";
      if (note.length > 300) return fail("Keep the note under 300 characters.");
      const tell = answered && !p.told;
      await redis([["SET", key(id), JSON.stringify({ ...p, answered, note, told: p.told || tell })]]);
      if (tell) {
        const [emails] = await redis([["SMEMBERS", prayingKey(id)]]);
        for (const email of ((emails as string[]) ?? []).filter((e) => e !== me.email)) {
          await notify(redis, email, { kind: "prayer", text: "A request you prayed for was answered", href: "/workspace/prayer" }, random(8), now());
        }
      }
      return json({ answered, note });
    }

    if (action === "prayer-remind") {
      // Toggle: "remind me tomorrow", or cancel it.
      const due = await reminders(me.email);
      const reminder = !(id in due);
      if (reminder) due[id] = now() + DAY; else delete due[id];
      await redis([["SET", remindKey(me.email), JSON.stringify(due)]]);
      return json({ reminder });
    }

    if (action === "prayer-encourage") {
      const text = str(b.text);
      if (!text || text.length > 300) return fail("Write a short encouragement, up to 300 characters.");
      if (!(await ctx.limit("community-prayer-encourage", req, 30, 86400))) return fail("You've sent a lot today. Try again tomorrow.", 429);
      const e: Encouragement = { id: random(8), by: { email: me.email, name: me.name }, text, at: now() };
      await redis([["LPUSH", encKey(id), JSON.stringify(e)], ["LTRIM", encKey(id), 0, 49]]);
      if (p.by.email !== me.email) {
        await notify(redis, p.by.email, { kind: "prayer", text: "Someone sent encouragement on your request", href: "/workspace/prayer" }, random(8), now());
      }
      return json({ ok: true });
    }

    // prayer-praying
    const [had] = await redis([["SISMEMBER", prayingKey(id), me.email]]);
    await redis([[had ? "SREM" : "SADD", prayingKey(id), me.email]]);
    if (!had && p.by.email !== me.email) {
      // Once per person per request, so toggling never spams the poster; the notice never names who.
      const [first] = await redis([["SADD", noticeKey(id), me.email]]);
      if (first) await notify(redis, p.by.email, { kind: "prayer", text: "Someone is praying for your request", href: "/workspace/prayer" }, random(8), now());
    }
    return json({ mine: !had });
  };
}
