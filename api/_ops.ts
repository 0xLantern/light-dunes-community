// Owner tools for running the workshop business: a private calendar feed for the trainer, emailing an invoice,
// recording part payments, a CSV export for accounting, and last month's numbers on screen.
// Spec: docs/superpowers/specs/2026-12-06-workshops-5-design.md
// Keys, under community:v1:
//   calkey   the secret key in the calendar feed URL (cal-feed?k=); rotate it to cut off an old link
// Reads wreq:* / wreqs (api/_workshops.ts), psess (api/_sessions.ts) and invset (api/_hosting.ts).
import { K, type Deps } from "./_community.js";
import { mailWrap } from "./_bookings.js";
import { requests, saveRequest } from "./_hosting.js";
import { monthNumbers } from "./_learning.js";

type Ctx = Deps & { isOwner: (req: Request) => Promise<boolean> };
type Session = { id: string; title: string; when: number; place: string; published: boolean };
type InvoiceSender = { name: string; email: string; currency: string };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const HEX = /^[a-f0-9]{8,64}$/;
const money = (n: number, cur: string) => `${cur} ${n.toFixed(2)}`;
const total = (items: { amount: number }[]) => items.reduce((n, x) => n + x.amount, 0);

// Same iCalendar helpers as src/community/ics.ts (the API can't import from src/).
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = (line: string) => line.match(/^.{1,75}|.{1,74}/g)!.join("\r\n ");
/** Workshops and sessions carry only a start time. */
const LENGTH = 2 * 3600_000;

/** One CSV cell: quoted when it holds a comma, quote or line break; a leading =+-@ is defused for spreadsheets. */
export const cell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ACTIONS = new Set(["cal-feed", "cal-feed-link", "invoice-email", "invoice-payment", "invoices-csv", "month-stats"]);

export function createOpsActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  async function feedKey(rotate = false): Promise<string> {
    const [old] = await redis([["GET", `${K}calkey`]]);
    if (typeof old === "string" && !rotate) return old;
    const k = random(16);
    await redis([["SET", `${K}calkey`, k]]);
    return k;
  }

  return async function opsActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const url = new URL(req.url);

    if (action === "cal-feed") {
      const [k] = await redis([["GET", `${K}calkey`]]);
      if (typeof k !== "string" || url.searchParams.get("k") !== k) return fail("This calendar link doesn't work.", 404);
      const t = now();
      const events = [
        // Each day of a multi-day workshop is its own event.
        ...(await requests(redis)).flatMap((r) => (r.booking && r.status !== "declined"
          ? [r.booking.when, ...(r.booking.days ?? [])].map((when, i) => ({ uid: i ? `w${r.id}-${i}` : `w${r.id}`, title: `${r.booking!.title} · ${r.org}`, when, place: r.booking!.place }))
          : [])),
        ...(parse<Session[]>((await redis([["GET", `${K}psess`]]))[0]) ?? []).filter((s) => s.published).map((s) => ({ uid: `s${s.id}`, title: s.title, when: s.when, place: s.place })),
      ];
      const lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Light Dunes//Workshops//EN", "X-WR-CALNAME:Light Dunes workshops",
        ...events.flatMap((e) => [
          "BEGIN:VEVENT", `UID:${e.uid}@lightdunes`, `DTSTAMP:${stamp(t)}`, `DTSTART:${stamp(e.when)}`, `DTEND:${stamp(e.when + LENGTH)}`,
          `SUMMARY:${icsText(e.title)}`, ...(e.place ? [`LOCATION:${icsText(e.place)}`] : []), "END:VEVENT",
        ]),
        "END:VCALENDAR",
      ];
      return new Response(lines.map(fold).join("\r\n") + "\r\n", { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" } });
    }

    if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (req.method === "GET") {
      if (action === "cal-feed-link") return json({ url: `${url.origin}/api/community?action=cal-feed&k=${await feedKey()}` });
      if (action === "month-stats") {
        const month = url.searchParams.get("month") ?? "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("Pick a month.");
        return json(await monthNumbers(redis, month));
      }
      if (action === "invoices-csv") {
        const head = ["Request", "Organisation", "Contact", "Email", "Status", "Workshop date", "Invoice", "Currency", "Total", "Paid", "Invoice status", "Paid on"];
        const rows = (await requests(redis)).map((r) => {
          const inv = r.invoice;
          const sum = inv ? total(inv.items) : null;
          const paid = inv ? (inv.status === "paid" ? sum : inv.paid ?? 0) : null;
          return [
            r.id, r.org, r.name, r.email, r.status, r.booking ? new Date(r.booking.when).toISOString().slice(0, 10) : "",
            inv?.number ?? "", inv?.currency ?? "", sum?.toFixed(2) ?? "", paid?.toFixed(2) ?? "", inv?.status ?? (inv ? "draft" : ""),
            inv?.paidAt ? new Date(inv.paidAt).toISOString().slice(0, 10) : "",
          ];
        });
        const csv = [head, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
        return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="workshops-${new Date(now()).toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
      }
      return fail("Method not allowed.", 405);
    }
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 5_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "cal-feed-link") return json({ url: `${url.origin}/api/community?action=cal-feed&k=${await feedKey(b.rotate === true)}` });

    const id = str(b.id, 32);
    const r = HEX.test(id) ? (await requests(redis)).find((x) => x.id === id) : undefined;
    if (!r?.invoice) return fail("Make the invoice first.", 404);
    const inv = r.invoice;
    const sum = total(inv.items);

    if (action === "invoice-payment") {
      const amount = Math.round(Number(b.amount) * 100) / 100;
      if (!Number.isFinite(amount) || amount < 0) return fail("Enter the amount received so far.");
      inv.paid = amount;
      if (amount >= sum) { inv.status = "paid"; inv.paidAt = now(); }
      else if (inv.status === "paid") { inv.status = "sent"; delete inv.paidAt; }
      await saveRequest(redis, r);
      return json({ invoice: inv });
    }

    // invoice-email
    const from = parse<InvoiceSender>((await redis([["GET", `${K}invset`]]))[0]);
    const balance = inv.paid ? sum - inv.paid : sum;
    // The sender block is name, UAE and email only: no street address.
    await ctx.send(r.email, `Invoice ${inv.number} from ${from?.name || "Light Dunes"}`, mailWrap(`
<p>Hi ${esc(r.name)},</p>
<p>Here is Invoice ${inv.number} for ${esc(r.org)}. It's due on ${esc(inv.due)}.</p>
<table style="border-collapse:collapse;width:100%;max-width:520px">
${inv.items.map((x) => `<tr><td style="border-bottom:1px solid #ddd;padding:6px 0">${esc(x.label)}</td><td style="border-bottom:1px solid #ddd;padding:6px 0;text-align:right">${esc(money(x.amount, inv.currency))}</td></tr>`).join("")}
<tr><th style="text-align:left;padding:6px 0">Total</th><th style="text-align:right;padding:6px 0">${esc(money(sum, inv.currency))}</th></tr>
${inv.paid ? `<tr><td style="padding:6px 0">Paid so far</td><td style="text-align:right">${esc(money(inv.paid, inv.currency))}</td></tr><tr><th style="text-align:left;padding:6px 0">Balance</th><th style="text-align:right">${esc(money(balance, inv.currency))}</th></tr>` : ""}
</table>
${inv.payUrl && inv.status !== "paid" ? `<p><a href="${esc(inv.payUrl)}" style="display:inline-block;background:#9A5222;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">Pay now</a></p>` : ""}
<p>Invoice date ${esc(inv.date)}. Bill to: ${esc(r.org)}, ${esc(r.name)}.</p>
<p>From: ${esc(from?.name || "Light Dunes")}, United Arab Emirates${from?.email ? `, ${esc(from.email)}` : ""}</p>`));
    if (inv.status !== "paid") { inv.status = "sent"; inv.sentAt = now(); }
    await saveRequest(redis, r);
    return json({ sent: true, invoice: inv });
  };
}
