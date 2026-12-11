// Batch 8 money tools: credit notes, the deposit percent, workshop costs, the add-on catalog, size pricing,
// and the money audit log (withAudit wraps every action part in api/community.ts).
// Spec: docs/superpowers/specs/2026-12-07-workshops-8-design.md
// Keys, under community:v1:
//   wdeposit       JSON { percent }, the deposit that confirms a booking (0 = none)
//   waddons        JSON { items: Addon[] }, the add-on catalog
//   wprices        JSON { tiers: { upTo, price }[] }, price by group size, smallest first
//   waudit         list of JSON AuditLine, newest first (the newest 500)
// Credit notes take their numbers from winvn (api/_hosting.ts) and live on the request (wreq:<id>.credits).
import { K, type Deps } from "./_community.js";
import { requests, saveRequest } from "./_hosting.js";
import type { WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & { isOwner: (req: Request) => Promise<boolean> };
export type Addon = { id: string; name: string; price: number };
type AuditLine = { at: number; who: "owner" | "host"; action: string; ref: string; detail: string };
type Part = (req: Request, action: string) => Promise<Response | null>;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const HEX = /^[a-f0-9]{8,64}$/;
const round2 = (n: number) => Math.round(n * 100) / 100;
const total = (items: { amount: number }[]) => round2(items.reduce((n, x) => n + x.amount, 0));
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** What credit notes have given back on a request. */
export const credited = (r: WorkshopRequest) => round2((r.credits ?? []).reduce((n, c) => n + c.amount, 0));

/** The deposit a booking still needs before it's confirmed, or null when there's none to show. */
export async function depositInfo(redis: Deps["redis"], r: WorkshopRequest) {
  const inv = r.invoice;
  if (!inv || inv.status === "paid") return null;
  const percent = parse<{ percent: number }>((await redis([["GET", `${K}wdeposit`]]))[0])?.percent ?? 0;
  if (!percent) return null;
  const amount = round2((total(inv.items) * percent) / 100);
  return { percent, amount, currency: inv.currency, paid: (inv.paid ?? 0) >= amount, url: inv.depositUrl ?? inv.payUrl ?? null };
}

/** Every money action that succeeds is written to the audit log. Host actions are marked "host". */
const MONEY = new Set([
  "workshop-invoice", "invoice-status", "invoice-payment", "invoice-email", "invoice-remind", "credit-note", "costs-save", "code-save", "code-delete",
  "bundle-save", "bundle-use", "sponsor-bill", "sponsor-invoice-paid", "deposit-settings-save", "addons-save", "prices-save", "booking-code", "booking-cancel", "request-erase",
]);
const HOST = new Set(["booking-code", "booking-cancel"]);
const DETAIL = ["amount", "percent", "status", "code", "reason", "kind"];

export function withAudit(ctx: Deps, part: Part): Part {
  const now = ctx.now ?? Date.now;
  return async (req, action) => {
    if (!MONEY.has(action) || req.method !== "POST") return part(req, action);
    const raw = await req.clone().text().catch(() => "");
    const res = await part(req, action);
    if (!res?.ok) return res;
    let b: Record<string, unknown> = {};
    try { b = JSON.parse(raw) as Record<string, unknown>; } catch { /* the action already accepted it */ }
    let ref = str(b.id, 32) || str(b.code, 20).toUpperCase() || (b.number !== undefined ? `#${str(String(b.number), 12)}` : "") || str(b.bundle, 32);
    // A host acts through their private link: log the request it belongs to, never the token.
    if (HOST.has(action) && HEX.test(str(b.t, 64))) ref = String((await ctx.redis([["GET", `${K}wtok:${str(b.t, 64)}`]]))[0] ?? "");
    const detail = DETAIL.flatMap((k) => (b[k] !== undefined && typeof b[k] !== "object" ? [`${k} ${str(String(b[k]), 80)}`] : []));
    if (Array.isArray(b.items)) detail.push(`${b.items.length} lines`);
    const line: AuditLine = { at: now(), who: HOST.has(action) ? "host" : "owner", action, ref, detail: detail.join(", ").slice(0, 200) };
    await ctx.redis([["LPUSH", `${K}waudit`, JSON.stringify(line)], ["LTRIM", `${K}waudit`, 0, 499]]);
    return res;
  };
}

const ACTIONS = new Set(["deposit-settings", "deposit-settings-save", "addons", "addons-save", "prices", "prices-save", "audit", "credit-note", "costs-save"]);

export function createLedgerActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const lines = (v: unknown, max: number) => (Array.isArray(v) ? v : []).slice(0, max).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const label = str(o.label, 120);
    const amount = round2(Number(o.amount));
    return label && Number.isFinite(amount) && amount >= 0 ? [{ label, amount }] : [];
  });

  return async function ledgerActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (req.method === "GET") {
      if (action === "deposit-settings") return json(parse<{ percent: number }>((await redis([["GET", `${K}wdeposit`]]))[0]) ?? { percent: 0 });
      if (action === "addons") return json(parse<{ items: Addon[] }>((await redis([["GET", `${K}waddons`]]))[0]) ?? { items: [] });
      if (action === "prices") return json(parse<{ tiers: { upTo: number; price: number }[] }>((await redis([["GET", `${K}wprices`]]))[0]) ?? { tiers: [] });
      if (action === "audit") {
        const [raw] = (await redis([["LRANGE", `${K}waudit`, 0, 99]])) as string[][];
        return json({ items: (raw ?? []).map((x) => JSON.parse(x) as AuditLine) });
      }
      return fail("Method not allowed.", 405);
    }
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 12_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "deposit-settings-save") {
      const percent = Math.round(Number(b.percent));
      if (!(percent >= 0 && percent <= 100)) return fail("The deposit is 0 to 100 percent.");
      await redis([["SET", `${K}wdeposit`, JSON.stringify({ percent })]]);
      return json({ percent });
    }

    if (action === "addons-save") {
      const old = parse<{ items: Addon[] }>((await redis([["GET", `${K}waddons`]]))[0])?.items ?? [];
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const name = str(o.name, 80);
        const price = round2(Number(o.price));
        if (name.length < 2 || !(price >= 0)) return [];
        // Keep the id of an add-on that's only renamed or repriced, so proposals that offer it still match.
        const id = old.some((a) => a.id === str(o.id, 32)) ? str(o.id, 32) : random(4);
        return [{ id, name, price }];
      });
      await redis([["SET", `${K}waddons`, JSON.stringify({ items })]]);
      return json({ items });
    }

    if (action === "prices-save") {
      const seen = new Set<number>();
      const tiers = (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 8).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const upTo = Math.round(Number(o.upTo)), price = round2(Number(o.price));
        if (!(upTo >= 1 && upTo <= 10_000 && price >= 0) || seen.has(upTo)) return [];
        seen.add(upTo);
        return [{ upTo, price }];
      }).sort((a, z) => a.upTo - z.upTo);
      await redis([["SET", `${K}wprices`, JSON.stringify({ tiers })]]);
      return json({ tiers });
    }

    const r = (await requests(redis)).find((x) => x.id === str(b.id, 32));
    if (!r) return fail("No such request.", 404);

    if (action === "costs-save") {
      r.costs = lines(b.items, 20);
      await saveRequest(redis, r);
      return json({ costs: r.costs });
    }

    // credit-note
    if (!r.invoice) return fail("Make the invoice first.");
    const amount = round2(Number(b.amount));
    const reason = str(b.reason, 200);
    const room = round2(total(r.invoice.items) - credited(r));
    if (!(amount > 0)) return fail("Enter the amount to credit.");
    if (amount > room) return fail(`That's more than is left on the invoice (${r.invoice.currency} ${room.toFixed(2)}).`);
    if (reason.length < 2) return fail("Say what the credit is for.");
    const number = Number((await redis([["INCR", `${K}winvn`]]))[0]);
    r.credits = [...(r.credits ?? []), { number, date: day(now()), amount, reason }];
    await saveRequest(redis, r);
    return json({ credits: r.credits });
  };
}
