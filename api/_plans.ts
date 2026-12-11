// Pay or donate what you can. A member tells us they donated (any amount) and
// pays outside the site; the owner checks it arrived and confirms it from the
// admin page, which makes them a Supporter for a year (a badge). Nothing here
// takes or moves money. Keys, under community:v1:
//   plr:<id>          a donation waiting to be confirmed
//   plreq             set of pending request ids
//   plmine:<email>    the member's pending request id
//   payinfo           how to pay, written by Xerxes in the admin page
import { K, notify, type Deps, type Member } from "./_community.js";
import { CURRENCY, extendPro, isPro, MAX_DONATION, MIN_DONATION, SUGGESTED, SUPPORTER_MONTHS } from "../src/community/plans.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** Where donation notices are emailed. */
  ownerEmail?: string;
};
type PlanRequest = { id: string; email: string; name: string; months: number; price: number; note: string; at: number };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ACTIONS = new Set(["plan", "plan-request", "plan-requests", "plan-activate", "plan-reject", "plan-instructions"]);

export function createPlanActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

  async function body(req: Request): Promise<Record<string, unknown> | Response> {
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    try {
      const raw = await req.text();
      if (raw.length > 5_000) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  async function settle(id: string, activate: boolean): Promise<Response> {
    const [raw] = await redis([["GET", `${K}plr:${id}`]]);
    const r = parse<PlanRequest>(raw);
    if (!r) return fail("No such request.", 404);
    const cmds: (string | number)[][] = [["SREM", `${K}plreq`, id], ["DEL", `${K}plmine:${r.email}`], ["DEL", `${K}plr:${id}`]];
    if (activate) {
      const [mraw] = await redis([["GET", `${K}m:${r.email}`]]);
      const m = parse<Member>(mraw);
      if (!m) return fail("That member no longer exists.", 404);
      m.proUntil = extendPro(m.proUntil, r.months, now());
      cmds.push(["SET", `${K}m:${r.email}`, JSON.stringify(m)]);
      await redis(cmds);
      const until = new Date(m.proUntil).toISOString().slice(0, 10);
      await notify(redis, r.email, { kind: "pro", text: `Thank you for your donation! You're a Supporter until ${until}.`, href: "/workspace/support" }, random(8), now());
      return json({ ok: true, proUntil: m.proUntil });
    }
    await redis(cmds);
    await notify(redis, r.email, { kind: "pro", text: "We couldn't find your donation yet. Reply to our email with the receipt and we'll check again.", href: "/workspace/support" }, random(8), now());
    return json({ ok: true });
  }

  return async function planActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const isGet = req.method === "GET";

    // Owner actions.
    if (action === "plan-requests" || action === "plan-activate" || action === "plan-reject" || action === "plan-instructions") {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "plan-requests") {
        const [ids] = await redis([["SMEMBERS", `${K}plreq`]]);
        const list = (ids as string[]) ?? [];
        const raws = list.length ? await redis(list.map((id) => ["GET", `${K}plr:${id}`])) : [];
        const items = raws.map((r) => parse<PlanRequest>(r)).filter((r): r is PlanRequest => r !== null).sort((a, b) => a.at - b.at);
        const [info] = await redis([["GET", `${K}payinfo`]]);
        return json({ items, instructions: (info as string | null) ?? "" });
      }
      const b = await body(req);
      if (b instanceof Response) return b;
      if (action === "plan-instructions") {
        await redis([["SET", `${K}payinfo`, typeof b.text === "string" ? b.text.slice(0, 2000) : ""]]);
        return json({ ok: true });
      }
      return settle(typeof b.id === "string" ? b.id : "", action === "plan-activate");
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (action === "plan" && isGet) {
      const [mine, info] = await redis([["GET", `${K}plmine:${me.email}`], ["GET", `${K}payinfo`]]);
      const pending = typeof mine === "string" ? parse<PlanRequest>((await redis([["GET", `${K}plr:${mine}`]]))[0]) : null;
      return json({
        supporter: isPro(me, now()),
        supporterUntil: me.proUntil ?? null,
        suggested: SUGGESTED,
        currency: CURRENCY,
        pending: pending && { amount: pending.price, at: pending.at },
        instructions: (info as string | null) ?? "",
      });
    }

    if (action !== "plan-request" || isGet) return fail("Method not allowed.", 405);
    const b = await body(req);
    if (b instanceof Response) return b;
    const amount = Math.round(Number(b.amount) * 100) / 100;
    if (!(amount >= MIN_DONATION && amount <= MAX_DONATION)) return fail(`Enter an amount between ${CURRENCY} ${MIN_DONATION} and ${CURRENCY} ${MAX_DONATION.toLocaleString("en")}.`);
    const [existing] = await redis([["GET", `${K}plmine:${me.email}`]]);
    if (typeof existing === "string") return fail("We're still confirming your last donation. Thank you for your patience.", 409);
    const r: PlanRequest = { id: random(8), email: me.email, name: me.name, months: SUPPORTER_MONTHS, price: amount, note: typeof b.note === "string" ? b.note.trim().slice(0, 300) : "", at: now() };
    await redis([["SET", `${K}plr:${r.id}`, JSON.stringify(r)], ["SADD", `${K}plreq`, r.id], ["SET", `${K}plmine:${me.email}`, r.id]]);
    const label = `${CURRENCY} ${r.price}`;
    // Best effort: the request is in the admin queue either way.
    await ctx.send(
      ctx.ownerEmail ?? "hi@xerxesduane.com",
      `Donation to confirm: ${label}`,
      `<p>${esc(me.name)} (${esc(me.email)}) says they donated ${esc(label)}.</p>${r.note ? `<p>Their note: ${esc(r.note)}</p>` : ""}<p>Check it arrived, then confirm it in the community admin page (/admin).</p>`,
    );
    return json({ id: r.id });
  };
}
