// Batch 7 money tools: promo and sponsor codes, the owner's own overdue reminders, the revenue dashboard,
// the cancellation policy and a host's cancel, sponsor invoices, workshop bundles, and the host terms.
// Spec: docs/superpowers/specs/2026-12-06-workshops-7-design.md
// Keys, under community:v1:
//   wcode:<CODE> / wcodes   see api/_codes.ts
//   wcancel        JSON { tiers: { days, percent }[] }, most days first
//   wterms         JSON { text, at }, the terms a host accepts with the proposal (api/_bookings.ts)
//   wspinv:<n>     JSON SponsorInvoice;  wspinvs  list of numbers, newest first (numbers from winvn, api/_hosting.ts)
//   wbundle:<id>   JSON Bundle;  wbundles  list of ids, newest first
// Reads wreq:* / wtok:* / wdates (api/_workshops.ts) and invset (api/_hosting.ts).
import { K, type Deps } from "./_community.js";
import { mailWrap, rtl } from "./_bookings.js";
import { credited } from "./_ledger.js";
import { CODE_RE, codeLine, readCode, takeCode, type Code } from "./_codes.js";
import { overdueMail, requests, saveRequest } from "./_hosting.js";
import type { OpenDate, WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & { isOwner: (req: Request) => Promise<boolean>; ownerEmail?: string };
type InvoiceSender = { name: string; email: string; currency: string };
type Tier = { days: number; percent: number };
export type SponsorInvoice = {
  number: number; code: string; sponsor: { name: string; email: string }; date: string; due: string; currency: string;
  items: { label: string; amount: number }[]; status: "sent" | "paid"; sentAt: number; paidAt?: number;
};
export type Bundle = {
  id: string; name: string; email: string; org: string; size: number; price: number; currency: string;
  paid: boolean; paidAt?: number; uses: string[]; at: number;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const HEX = /^[a-f0-9]{8,64}$/;
const DAY = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;
const total = (items: { amount: number }[]) => round2(items.reduce((n, x) => n + x.amount, 0));
const money = (n: number, cur: string) => `${cur} ${n.toFixed(2)}`;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The fee percent for cancelling with daysLeft to go: the first tier (most days first) whose days fits. */
export const cancelPercent = (tiers: Tier[], daysLeft: number) => tiers.find((t) => daysLeft >= t.days)?.percent ?? 0;

const ACTIONS = new Set([
  "codes", "code-save", "code-delete", "invoices-overdue", "invoice-remind", "revenue", "cancel-policy", "cancel-policy-save",
  "sponsor-bill", "sponsor-invoices", "sponsor-invoice-paid", "bundles", "bundle-save", "bundle-use", "terms", "terms-save",
  "booking-code", "booking-cancel",
]);
const HOST = new Set(["booking-code", "booking-cancel"]);

export function createDealActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const sender = async () => parse<InvoiceSender>((await redis([["GET", `${K}invset`]]))[0]) ?? { name: "", email: "", currency: "AED" };
  const tiers = async () => parse<{ tiers: Tier[] }>((await redis([["GET", `${K}wcancel`]]))[0])?.tiers ?? [];
  async function listOf<T>(listKey: string, prefix: string): Promise<T[]> {
    const [ids] = (await redis([["LRANGE", `${K}${listKey}`, 0, -1]])) as string[][];
    if (!ids?.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}${prefix}${id}`]))).flatMap((x) => (typeof x === "string" ? [JSON.parse(x) as T] : []));
  }
  async function byToken(t: string): Promise<WorkshopRequest | null> {
    if (!HEX.test(t)) return null;
    const [id] = await redis([["GET", `${K}wtok:${t}`]]);
    return typeof id === "string" ? parse<WorkshopRequest>((await redis([["GET", `${K}wreq:${id}`]]))[0]) : null;
  }
  const balance = (inv: NonNullable<WorkshopRequest["invoice"]>) => round2(total(inv.items) - (inv.status === "paid" ? total(inv.items) : inv.paid ?? 0));

  async function overdue() {
    const t = now();
    const today = day(t);
    return (await requests(redis)).flatMap((r) => {
      const inv = r.invoice;
      if (!inv || inv.status !== "sent" || inv.due >= today || balance(inv) <= 0) return [];
      return [{
        id: r.id, org: r.org, name: r.name, email: r.email, number: inv.number, due: inv.due, currency: inv.currency, balance: balance(inv),
        days: Math.floor((t - Date.parse(`${inv.due}T00:00:00Z`)) / DAY), reminders: inv.reminders?.length ?? 0, last: inv.reminders?.at(-1) ?? null,
      }];
    }).sort((a, z) => z.days - a.days);
  }

  async function revenue() {
    const t = now();
    const today = day(t);
    const d = new Date(t);
    const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7));
    const by = new Map(months.map((m) => [m, { month: m, invoiced: 0, received: 0, outstanding: 0, costs: 0 }]));
    const workshops: { id: string; org: string; title: string; when: number; currency: string; income: number; costs: number; profit: number }[] = [];
    const aging = { notDue: 0, d30: 0, d60: 0, over60: 0 };
    const add = (date: string, invoiced: number, received: number) => {
      const row = by.get(date.slice(0, 7));
      if (!row) return;
      row.invoiced = round2(row.invoiced + invoiced);
      row.received = round2(row.received + received);
      row.outstanding = round2(row.invoiced - row.received);
    };
    const age = (due: string, owed: number) => {
      if (owed <= 0) return;
      const late = Math.floor((t - Date.parse(`${due}T00:00:00Z`)) / DAY);
      const k = due >= today ? "notDue" : late <= 30 ? "d30" : late <= 60 ? "d60" : "over60";
      aging[k] = round2(aging[k] + owed);
    };
    for (const r of await requests(redis)) {
      const inv = r.invoice;
      // Credit notes (batch 8) are money given back: off both invoiced and received, in their own month.
      for (const c of r.credits ?? []) add(c.date, -c.amount, -c.amount);
      const spent = total(r.costs ?? []);
      if (r.booking && spent) { const row = by.get(day(r.booking.when).slice(0, 7)); if (row) row.costs = round2(row.costs + spent); }
      if (r.booking && (inv?.status || spent)) {
        const income = inv?.status ? round2(total(inv.items) - credited(r)) : 0;
        workshops.push({ id: r.id, org: r.org, title: r.booking.title, when: r.booking.when, currency: inv?.currency ?? "", income, costs: spent, profit: round2(income - spent) });
      }
      if (!inv?.status) continue; // a draft hasn't been sent
      add(inv.date, total(inv.items), total(inv.items) - balance(inv));
      if (inv.status === "sent") age(inv.due, balance(inv));
    }
    for (const s of await listOf<SponsorInvoice>("wspinvs", "wspinv:")) {
      add(s.date, total(s.items), s.status === "paid" ? total(s.items) : 0);
      if (s.status === "sent") age(s.due, total(s.items));
    }
    for (const b of await listOf<Bundle>("wbundles", "wbundle:")) if (b.paid && b.paidAt) add(day(b.paidAt), b.price, b.price);
    return { months: [...by.values()], aging, workshops: workshops.sort((a, z) => z.when - a.when).slice(0, 50) };
  }

  return async function dealActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (!HOST.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (action === "codes") {
        const [codes] = (await redis([["SMEMBERS", `${K}wcodes`]])) as string[][];
        const items = (codes ?? []).length ? (await redis(codes.map((c) => ["GET", `${K}wcode:${c}`]))).flatMap((x) => (typeof x === "string" ? [JSON.parse(x) as Code] : [])) : [];
        return json({ items: items.sort((a, z) => a.code.localeCompare(z.code)) });
      }
      if (action === "invoices-overdue") return json({ items: await overdue() });
      if (action === "revenue") return json(await revenue());
      if (action === "cancel-policy") return json({ tiers: await tiers() });
      if (action === "terms") return json(parse<{ text: string; at: number }>((await redis([["GET", `${K}wterms`]]))[0]) ?? { text: "", at: 0 });
      if (action === "sponsor-invoices") return json({ items: await listOf<SponsorInvoice>("wspinvs", "wspinv:") });
      if (action === "bundles") {
        const rs = new Map((await requests(redis)).map((r) => [r.id, r]));
        return json({
          items: (await listOf<Bundle>("wbundles", "wbundle:")).map((b) => ({
            ...b, used: b.uses.map((id) => { const r = rs.get(id); return { id, org: r?.org ?? "", title: r?.booking?.title ?? "", when: r?.booking?.when ?? null }; }),
          })),
        });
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

    if (action === "booking-code") {
      const r = await byToken(str(b.t, 64));
      if (!r) return fail("This link doesn't work.", 404);
      if (r.invoice?.status === "paid") return fail("This booking is already paid.");
      if (!(await ctx.limit("community-booking-code", req, 10, 3600))) return fail("Too many tries. Try again in an hour.", 429);
      const bad = await takeCode(redis, r, str(b.code, 20), now());
      if (bad) return fail(bad);
      // An invoice that's already made gets the code's line now.
      if (r.invoice) {
        const own = r.invoice.items.filter((x) => x.amount >= 0);
        const off = codeLine(r.code!, own);
        r.invoice.items = off ? [...own, off] : own;
        if (r.code!.kind === "sponsor") r.code!.covered = off ? -off.amount : 0;
      }
      await saveRequest(redis, r);
      return json({ code: { code: r.code!.code, kind: r.code!.kind, sponsor: r.code!.sponsor?.name ?? null }, invoice: r.invoice ?? null });
    }

    if (action === "booking-cancel") {
      const r = await byToken(str(b.t, 64));
      if (!r?.booking || r.status !== "booked") return fail("There's no booked workshop to cancel.", 404);
      const t = now();
      if (r.booking.when <= t) return fail("The workshop has already started. Reply to our email instead.", 409);
      const percent = cancelPercent(await tiers(), Math.floor((r.booking.when - t) / DAY));
      const inv = r.invoice;
      let fee: number | null = null;
      if (inv) {
        const sum = total(inv.items);
        fee = round2((sum * percent) / 100);
        // A paid invoice stays as it is: the owner refunds by hand.
        if (inv.status !== "paid") inv.items = [{ label: `Cancellation fee (${percent}% of ${money(sum, inv.currency)})`, amount: fee }];
      }
      const reason = str(b.reason, 500);
      r.cancel = { at: t, percent, fee, reason };
      r.status = "cancelled";
      const dates = parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? [];
      for (const d of dates) if (d.booked === r.id) delete d.booked;
      await redis([["SET", `${K}wdates`, JSON.stringify(dates)], ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
      const feeText = fee === null ? (percent ? `A ${percent}% cancellation fee applies; we'll send the invoice.` : "There's no cancellation fee.") : `The cancellation fee is ${money(fee, inv!.currency)} (${percent}%).`;
      if (r.lang === "ar") {
        const feeAr = fee === null ? (percent ? `تُطبَّق رسوم إلغاء بنسبة ${percent}%، وسنرسل لك الفاتورة.` : "لا توجد رسوم إلغاء.") : `رسوم الإلغاء ${money(fee, inv!.currency)} (${percent}%).`;
        await ctx.send(r.email, `تم الإلغاء: ${r.booking.title}`, mailWrap(rtl(`<p>مرحباً ${esc(r.name)}،</p><p>ألغينا <strong>${esc(r.booking.title)}</strong> الخاصة بـ ${esc(r.org)}. ${esc(feeAr)}</p><p>يسعدنا العمل معكم في وقت آخر.</p>`)));
      } else await ctx.send(r.email, `Cancelled: ${r.booking.title}`, mailWrap(`<p>Hi ${esc(r.name)},</p><p>We've cancelled <strong>${esc(r.booking.title)}</strong> for ${esc(r.org)}. ${esc(feeText)}</p><p>We'd love to work with you another time.</p>`));
      if (ctx.ownerEmail) await ctx.send(ctx.ownerEmail, `${r.org} cancelled their workshop`, mailWrap(`<p>${esc(r.name)} at ${esc(r.org)} cancelled "${esc(r.booking.title)}" ${Math.floor((r.booking.when - t) / DAY)} days before. ${esc(feeText)}</p>
${reason ? `<p>“${esc(reason)}”</p>` : ""}${inv?.status === "paid" ? "<p>The invoice was already paid: refund the difference by hand.</p>" : ""}<p>The open date is free again.</p>`));
      return json({ cancel: r.cancel, invoice: r.invoice ?? null });
    }

    if (action === "code-save") {
      const code = str(b.code, 20).toUpperCase();
      if (!CODE_RE.test(code)) return fail("A code is 3 to 20 letters, numbers or dashes.");
      const kind = b.kind === "sponsor" ? "sponsor" : "promo";
      const percent = Math.round(Number(b.percent) || 0);
      const amount = round2(Number(b.amount) || 0);
      const expires = str(b.expires, 10);
      if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) return fail("Pick the last day the code works, or leave it empty.");
      const old = await readCode(redis, code);
      const c: Code = { code, kind, expires, limit: Math.max(0, Math.round(Number(b.limit) || 0)), used: old?.used ?? 0 };
      if (kind === "promo") {
        if (percent > 0 && percent <= 100) c.percent = percent;
        else if (amount > 0) c.amount = amount;
        else return fail("Give a percent off (1 to 100) or an amount off.");
      } else {
        const sponsor: NonNullable<Code["sponsor"]> = { name: str(b.sponsorName, 100), email: str(b.sponsorEmail, 254).toLowerCase(), ...(b.sponsorLang === "ar" ? { lang: "ar" as const } : {}) };
        if (sponsor.name.length < 2 || !EMAIL.test(sponsor.email)) return fail("Give the sponsor's name and email.");
        if (amount <= 0) return fail("Give the most the sponsor covers per booking.");
        c.amount = amount;
        c.sponsor = sponsor;
      }
      await redis([["SET", `${K}wcode:${code}`, JSON.stringify(c)], ["SADD", `${K}wcodes`, code]]);
      return json({ code: c });
    }

    if (action === "code-delete") {
      const code = str(b.code, 20).toUpperCase();
      await redis([["DEL", `${K}wcode:${code}`], ["SREM", `${K}wcodes`, code]]);
      return json({ ok: true });
    }

    if (action === "cancel-policy-save") {
      const seen = new Set<number>();
      const list = (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 6).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const days = Math.round(Number(o.days)), percent = Math.round(Number(o.percent));
        if (!(days >= 0 && days <= 365 && percent >= 0 && percent <= 100) || seen.has(days)) return [];
        seen.add(days);
        return [{ days, percent }];
      }).sort((a, z) => z.days - a.days);
      await redis([["SET", `${K}wcancel`, JSON.stringify({ tiers: list })]]);
      return json({ tiers: list });
    }

    if (action === "terms-save") {
      const text = str(b.text, 5000);
      await redis([text ? ["SET", `${K}wterms`, JSON.stringify({ text, at: now() })] : ["DEL", `${K}wterms`]]);
      return json({ text });
    }

    if (action === "sponsor-invoice-paid") {
      const n = Math.round(Number(b.number));
      const s = parse<SponsorInvoice>((await redis([["GET", `${K}wspinv:${n}`]]))[0]);
      if (!s) return fail("No such invoice.", 404);
      s.status = "paid";
      s.paidAt = now();
      await redis([["SET", `${K}wspinv:${n}`, JSON.stringify(s)]]);
      return json({ invoice: s });
    }

    if (action === "sponsor-bill") {
      const c = await readCode(redis, str(b.code, 20));
      if (!c?.sponsor) return fail("No such sponsor code.", 404);
      const rs = (await requests(redis)).filter((r) => r.code?.code === c.code && (r.code.covered ?? 0) > 0 && !r.code.billed && r.invoice);
      if (!rs.length) return fail("Nothing new to bill this sponsor for.", 404);
      const from = await sender();
      if (!from.name || !from.email) return fail("Set the invoice sender's name and email first.");
      const number = Number((await redis([["INCR", `${K}winvn`]]))[0]);
      const t = now();
      const s: SponsorInvoice = {
        number, code: c.code, sponsor: c.sponsor, date: day(t), due: day(t + 14 * DAY), currency: rs[0].invoice!.currency,
        items: rs.map((r) => ({ label: `${r.org}: ${r.booking?.title ?? "workshop"} (invoice ${r.invoice!.number})`, amount: r.code!.covered! })),
        status: "sent", sentAt: t,
      };
      for (const r of rs) r.code!.billed = number;
      await redis([["SET", `${K}wspinv:${number}`, JSON.stringify(s)], ["LPUSH", `${K}wspinvs`, String(number)], ...rs.map((r) => ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)])]);
      const rows = s.items.map((x) => `<tr><td style="border-bottom:1px solid #ddd;padding:6px 0">${esc(x.label)}</td><td style="border-bottom:1px solid #ddd;padding:6px 0;text-align:left">${esc(money(x.amount, s.currency))}</td></tr>`).join("");
      // The sender block is name, UAE and email only: no street address.
      if (c.sponsor.lang === "ar") {
        await ctx.send(c.sponsor.email, `الفاتورة رقم ${number} من ${from.name}`, mailWrap(rtl(`
<p>مرحباً ${esc(c.sponsor.name)}،</p>
<p>شكراً لرعايتكم هذه الورش. مرفق الفاتورة رقم ${number}، وموعد استحقاقها ${esc(s.due)}.</p>
<table style="border-collapse:collapse;width:100%;max-width:520px">${rows}
<tr><th style="text-align:right;padding:6px 0">الإجمالي</th><th style="text-align:left;padding:6px 0">${esc(money(total(s.items), s.currency))}</th></tr>
</table>
<p>تاريخ الفاتورة ${esc(s.date)}. الفاتورة باسم: ${esc(c.sponsor.name)}.</p>
<p>من: ${esc(from.name)}، الإمارات العربية المتحدة، ${esc(from.email)}</p>`)));
        return json({ invoice: s });
      }
      await ctx.send(c.sponsor.email, `Invoice ${number} from ${from.name}`, mailWrap(`
<p>Hi ${esc(c.sponsor.name)},</p>
<p>Thank you for sponsoring these workshops. Here is Invoice ${number}, due on ${esc(s.due)}.</p>
<table style="border-collapse:collapse;width:100%;max-width:520px">
${s.items.map((x) => `<tr><td style="border-bottom:1px solid #ddd;padding:6px 0">${esc(x.label)}</td><td style="border-bottom:1px solid #ddd;padding:6px 0;text-align:right">${esc(money(x.amount, s.currency))}</td></tr>`).join("")}
<tr><th style="text-align:left;padding:6px 0">Total</th><th style="text-align:right;padding:6px 0">${esc(money(total(s.items), s.currency))}</th></tr>
</table>
<p>Invoice date ${esc(s.date)}. Bill to: ${esc(c.sponsor.name)}.</p>
<p>From: ${esc(from.name)}, United Arab Emirates, ${esc(from.email)}</p>`));
      return json({ invoice: s });
    }

    if (action === "bundle-save") {
      const id = HEX.test(str(b.id, 32)) ? str(b.id, 32) : "";
      const old = id ? parse<Bundle>((await redis([["GET", `${K}wbundle:${id}`]]))[0]) : null;
      if (id && !old) return fail("No such bundle.", 404);
      const x: Bundle = {
        id: old?.id ?? random(8), name: str(b.name, 80), email: str(b.email, 254).toLowerCase(), org: str(b.org, 120),
        size: Math.min(50, Math.max(1, Math.round(Number(b.size) || 0))), price: Math.max(0, round2(Number(b.price) || 0)),
        currency: str(b.currency, 3).toUpperCase() || (await sender()).currency || "AED", paid: b.paid === true, uses: old?.uses ?? [], at: old?.at ?? now(),
      };
      if (x.name.length < 2) return fail("Name the bundle, for example \"3 workshops\".");
      if (!EMAIL.test(x.email)) return fail("Enter the host's email.");
      if (x.size < x.uses.length) return fail(`${x.uses.length} workshops already use this bundle.`);
      if (x.paid) x.paidAt = old?.paidAt ?? now();
      await redis([["SET", `${K}wbundle:${x.id}`, JSON.stringify(x)], ...(old ? [] : [["LPUSH", `${K}wbundles`, x.id]])]);
      return json({ bundle: x });
    }

    if (action === "bundle-use") {
      const x = parse<Bundle>((await redis([["GET", `${K}wbundle:${str(b.bundle, 32)}`]]))[0]);
      if (!x) return fail("No such bundle.", 404);
      const r = (await requests(redis)).find((q) => q.id === str(b.id, 32));
      if (!r) return fail("No such request.", 404);
      if (b.undo === true) {
        x.uses = x.uses.filter((u) => u !== r.id);
        if (r.bundle === x.id) delete r.bundle;
      } else {
        if (r.bundle && r.bundle !== x.id) return fail("This workshop already counts against another bundle.");
        if (!x.uses.includes(r.id)) {
          if (x.uses.length >= x.size) return fail(`All ${x.size} workshops in this bundle are used.`, 409);
          x.uses.push(r.id);
        }
        r.bundle = x.id;
      }
      await redis([["SET", `${K}wbundle:${x.id}`, JSON.stringify(x)], ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
      return json({ bundle: x });
    }

    // invoice-remind
    const r = (await requests(redis)).find((q) => q.id === str(b.id, 32));
    if (!r?.invoice || r.invoice.status !== "sent" || balance(r.invoice) <= 0) return fail("That invoice isn't waiting for payment.", 404);
    const m = overdueMail(r, (await sender()).name);
    await ctx.send(r.email, m.subject, m.html);
    r.invoice.reminders = [...(r.invoice.reminders ?? []), now()];
    await saveRequest(redis, r);
    return json({ reminders: r.invoice.reminders });
  };
}
