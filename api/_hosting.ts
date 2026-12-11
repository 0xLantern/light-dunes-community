// Around a booked workshop: the waitlist, the host's prep form, the attendees' pre-survey,
// walk-ins, invoices, and the timed emails after the day (7-day follow-up, 90-day repeat nudge).
// Spec: docs/superpowers/specs/2026-12-06-workshops-3-design.md
// Keys, under community:v1:
//   wwait          list of JSON Waiter;  wwaitby  set of their emails
//   wdann          set of open-date ids already announced to the waitlist
//   wpre:<id>      list of JSON { level, hope };  wpreby:<id>  set of emails who answered
//   wwalk:<id>     list of JSON { name, email } walk-ins without a member account
//   invset         JSON { name, email, currency } the invoice sender (name, UAE, email only)
//   winvn          invoice number counter
//   wgal:<id>      list of photo ids for a booked workshop's gallery (each photo at wphoto:<pid>, served by workshop-photo)
import { K, type Deps, type Member } from "./_community.js";
import { mailWrap, rtl } from "./_bookings.js";
import { readCourse } from "./_courses.js";
import { blackouts, type OpenDate, type WorkshopRequest } from "./_workshops.js";
import { codeLine } from "./_codes.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
type Waiter = { name: string; email: string; org: string; at: number };
type InvoiceSender = { name: string; email: string; currency: string };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const HEX = /^[a-f0-9]{8,64}$/;
const DAY = 86_400_000;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function requests(redis: Deps["redis"]): Promise<WorkshopRequest[]> {
  const [ids] = (await redis([["LRANGE", `${K}wreqs`, 0, -1]])) as string[][];
  if (!ids?.length) return [];
  return (await redis(ids.map((id) => ["GET", `${K}wreq:${id}`]))).flatMap((r) => (typeof r === "string" ? [JSON.parse(r) as WorkshopRequest] : []));
}
export const saveRequest = (redis: Deps["redis"], r: WorkshopRequest) => redis([["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
const save = saveRequest;

/** The past-due reminder email (the automatic one below, and the owner's own from /admin, api/_deals.ts). */
export function overdueMail(r: WorkshopRequest, fromName?: string): { subject: string; html: string } {
  const inv = r.invoice!;
  const total = inv.items.reduce((n, x) => n + x.amount, 0);
  if (r.lang === "ar") return {
    subject: `الفاتورة رقم ${inv.number} تجاوزت تاريخ الاستحقاق`,
    html: mailWrap(rtl(`
<p>مرحباً ${esc(r.name)}،</p>
<p>نذكّرك بلطف بأن الفاتورة رقم ${inv.number} الخاصة بـ ${esc(r.org)} (${esc(inv.currency)} ${total.toFixed(2)}) كان موعد استحقاقها ${esc(inv.due)}.${inv.paid ? ` شكراً لك على مبلغ ${esc(inv.currency)} ${inv.paid.toFixed(2)} الذي وصلنا حتى الآن؛ والمتبقي ${esc(inv.currency)} ${(total - inv.paid).toFixed(2)}.` : ""}</p>
${inv.payUrl ? `<p><a href="${esc(inv.payUrl)}">ادفع الآن</a></p>` : ""}
<p>إذا كنت قد دفعت بالفعل فشكراً لك، ويمكنك تجاهل هذه الرسالة. وإذا كان هناك أي استفسار، يكفي الرد على هذا البريد.</p>`)),
  };
  return {
    subject: `Invoice ${inv.number} is past its due date`,
    html: mailWrap(`
<p>Hi ${esc(r.name)},</p>
<p>A friendly reminder that Invoice ${inv.number} for ${esc(r.org)} (${esc(inv.currency)} ${total.toFixed(2)}) was due on ${esc(inv.due)}.${inv.paid ? ` Thank you for the ${esc(inv.currency)} ${inv.paid.toFixed(2)} received so far; the balance is ${esc(inv.currency)} ${(total - inv.paid).toFixed(2)}.` : ""}</p>
${inv.payUrl ? `<p><a href="${esc(inv.payUrl)}">Pay now</a></p>` : ""}
<p>If you've already paid, thank you, and please ignore this email. If anything is unclear, just reply${fromName ? ` to ${esc(fromName)}` : ""}.</p>`),
  };
}

/** Timed emails: new dates to the waitlist, the 7-day attendee follow-up, the 90-day host nudge. Run by workshop-tick. */
export async function hostingTick(ctx: Deps, origin: string): Promise<{ waitlist: number; after: number; nudges: number; invoiceReminders: number }> {
  const { redis } = ctx;
  const now = (ctx.now ?? Date.now)();
  const today = new Date(now).toISOString().slice(0, 10);
  let waitlist = 0, after = 0, nudges = 0;

  // New open dates go to everyone waiting, once; then the list starts fresh.
  const [rawDates, rawWait, announced] = await redis([["GET", `${K}wdates`], ["LRANGE", `${K}wwait`, 0, -1], ["SMEMBERS", `${K}wdann`]]);
  const away = await blackouts(redis);
  const fresh = (parse<OpenDate[]>(rawDates) ?? []).filter((d) => !d.booked && d.date >= today && !away.has(d.date) && !(announced as string[]).includes(d.id));
  if (fresh.length) {
    const waiters = (rawWait as string[]).map((x) => JSON.parse(x) as Waiter);
    const list = fresh.map((d) => `<li>${esc(d.date)} · ${esc(d.slot)}</li>`).join("");
    for (const w of waiters) {
      await ctx.send(w.email, "New workshop dates are open", mailWrap(`<p>Hi ${esc(w.name)},</p><p>You asked us to tell you when new workshop dates open. These are available now:</p><ul>${list}</ul><p><a href="${esc(`${origin}/workshops#request`)}">Pick a date</a></p>`));
      waitlist++;
    }
    await redis([["SADD", `${K}wdann`, ...fresh.map((d) => d.id)], ["DEL", `${K}wwait`], ["DEL", `${K}wwaitby`]]);
  }

  const rs = (await requests(redis)).filter((r) => r.booking && (r.status === "booked" || r.status === "done"));
  let nextCourse: { slug: string; title: string } | null | undefined;
  for (const r of rs) {
    const b = r.booking!;
    if (!r.afterSent && b.when + 7 * DAY <= now) {
      r.afterSent = true;
      await save(redis, r);
      if (nextCourse === undefined) {
        const [slugs] = (await redis([["LRANGE", `${K}courses`, 0, 19]])) as string[][];
        const cs = await Promise.all((slugs ?? []).map((s) => readCourse(redis, s)));
        const c = cs.find((x) => x?.published);
        nextCourse = c ? { slug: c.slug, title: c.title } : null;
      }
      const [emails] = (await redis([["SMEMBERS", `${K}wattend:${r.id}`]])) as string[][];
      for (const email of emails ?? []) {
        const [certId, rawM, off] = await redis([["GET", `${K}wcertid:${r.id}:${email}`], ["GET", `${K}m:${email}`], ["SISMEMBER", `${K}nomail`, email]]);
        if (off) continue;
        const m = parse<Member>(rawM);
        await ctx.send(email, `After "${b.title}": your certificate and materials`, mailWrap(`
<p>Hi ${esc(m?.name ?? "there")},</p>
<p>Thank you for coming to <strong>${esc(b.title)}</strong> with ${esc(r.org)}.</p>
${typeof certId === "string" ? `<p><a href="${esc(`${origin}/certificate/${certId}`)}">Your certificate</a></p>` : ""}
${r.materials?.length ? `<p>The slides and handouts:</p><ul>${r.materials.map((x) => `<li><a href="${esc(x.url)}">${esc(x.label)}</a></li>`).join("")}</ul>` : ""}
${nextCourse ? `<p>Keep going with a free course: <a href="${esc(`${origin}/courses/${nextCourse.slug}`)}">${esc(nextCourse.title)}</a></p>` : ""}`));
        after++;
      }
    }
    if (!r.nudged && b.when + 90 * DAY <= now) {
      r.nudged = true;
      await save(redis, r);
      const [fbs] = (await redis([["LRANGE", `${K}wfb:${r.id}`, 0, -1]])) as string[][];
      const ratings = (fbs ?? []).map((f) => (JSON.parse(f) as { rating: number }).rating);
      const score = ratings.length ? `Your team rated it ${(ratings.reduce((n, x) => n + x, 0) / ratings.length).toFixed(1)} out of 5. ` : "";
      await ctx.send(r.email, `Ready for the next workshop at ${r.org}?`, mailWrap(`
<p>Hi ${esc(r.name)},</p>
<p>It's been three months since <strong>${esc(b.title)}</strong>. ${esc(score)}Many teams follow up with a second session to go deeper or bring in new people.</p>
<p><a href="${esc(`${origin}/workshops#request`)}">Ask about a follow-up workshop</a></p>`));
      nudges++;
    }
  }

  // One reminder 3 days after an unpaid invoice's due date.
  let invoiceReminders = 0;
  const from = parse<InvoiceSender>((await redis([["GET", `${K}invset`]]))[0]);
  for (const r of await requests(redis)) {
    const inv = r.invoice;
    if (!inv || inv.status !== "sent" || inv.reminded) continue;
    if (Date.parse(`${inv.due}T00:00:00Z`) + 3 * DAY > now) continue;
    inv.reminded = true;
    await save(redis, r);
    const m = overdueMail(r, from?.name);
    await ctx.send(r.email, m.subject, m.html);
    invoiceReminders++;
  }
  return { waitlist, after, nudges, invoiceReminders };
}

const ACTIONS = new Set([
  "waitlist-join", "waitlist", "host-prep", "workshop-presurvey", "workshop-walkin", "invoice-settings", "workshop-invoice",
  "invoice-status", "workshop-gallery-add", "workshop-gallery-remove", "workshop-pack",
]);
const OWNER = new Set(["waitlist", "workshop-walkin", "invoice-settings", "workshop-invoice", "invoice-status", "workshop-gallery-add", "workshop-gallery-remove", "workshop-pack"]);
const IMAGE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

export function createHostingActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const getReq = async (id: string) => (HEX.test(id) ? parse<WorkshopRequest>((await redis([["GET", `${K}wreq:${id}`]]))[0]) : null);
  const sender = async () => parse<InvoiceSender>((await redis([["GET", `${K}invset`]]))[0]) ?? { name: "", email: "", currency: "AED" };

  return async function hostingActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (OWNER.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (req.method === "GET") {
      if (action === "waitlist") {
        const [raw] = (await redis([["LRANGE", `${K}wwait`, 0, -1]])) as string[][];
        return json({ items: (raw ?? []).map((x) => JSON.parse(x) as Waiter) });
      }
      if (action === "invoice-settings") return json(await sender());
      return fail("Method not allowed.", 405);
    }
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > (action === "workshop-gallery-add" ? 250_000 : 20_000)) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "waitlist-join") {
      if (str(b.website, 200)) return json({ ok: true });
      const w: Waiter = { name: str(b.name, 80), email: str(b.email, 254).toLowerCase(), org: str(b.org, 120), at: now() };
      if (w.name.length < 2) return fail("Tell us your name.");
      if (!EMAIL.test(w.email)) return fail("Enter a valid email address.");
      if (!(await ctx.limit("community-waitlist", req, 5, 3600))) return fail("Too many tries. Try again in an hour.", 429);
      const [fresh] = await redis([["SADD", `${K}wwaitby`, w.email]]);
      if (fresh) await redis([["RPUSH", `${K}wwait`, JSON.stringify(w)]]);
      return json({ ok: true });
    }

    if (action === "host-prep") {
      const t = str(b.t, 64);
      const [id] = HEX.test(t) ? await redis([["GET", `${K}wtok:${t}`]]) : [null];
      const r = typeof id === "string" ? await getReq(id) : null;
      if (!r) return fail("This link doesn't work.", 404);
      r.hostPrep = { room: str(b.room, 500), av: str(b.av, 500), questions: str(b.questions, 1000), at: now() };
      await save(redis, r);
      return json({ hostPrep: r.hostPrep });
    }

    if (action === "workshop-presurvey") {
      const me = await ctx.member(req);
      if (!me) return fail("Sign in first.", 401);
      const r = await getReq(str(b.id, 32));
      if (!r?.booking || !r.attendKey || str(b.k, 64) !== r.attendKey) return fail("This sign-in code doesn't work.", 404);
      const [first] = await redis([["SADD", `${K}wpreby:${r.id}`, me.email]]);
      if (!first) return fail("You've already answered. Thank you!", 409);
      const level = Math.min(5, Math.max(1, Math.round(Number(b.level) || 1)));
      await redis([["RPUSH", `${K}wpre:${r.id}`, JSON.stringify({ level, hope: str(b.hope, 500) })]]);
      return json({ ok: true });
    }

    if (action === "invoice-settings") {
      const s: InvoiceSender = { name: str(b.name, 100), email: str(b.email, 254), currency: str(b.currency, 3).toUpperCase() || "AED" };
      if (s.email && !EMAIL.test(s.email)) return fail("Enter a valid email address.");
      await redis([["SET", `${K}invset`, JSON.stringify(s)]]);
      return json(s);
    }

    const r = await getReq(str(b.id, 32));
    if (!r) return fail("No such request.", 404);

    if (action === "workshop-walkin") {
      const name = str(b.name, 80);
      const email = str(b.email, 254).toLowerCase();
      if (name.length < 2) return fail("Enter their name.");
      if (!r.booking) return fail("Book the workshop first.");
      // A walk-in who is already a member counts as signed in, so they get a certificate too.
      const [m] = EMAIL.test(email) ? await redis([["GET", `${K}m:${email}`]]) : [null];
      if (typeof m === "string") {
        await redis([["SADD", `${K}wattend:${r.id}`, email]]);
        return json({ member: true });
      }
      await redis([["RPUSH", `${K}wwalk:${r.id}`, JSON.stringify({ name, email: EMAIL.test(email) ? email : "" })]]);
      return json({ member: false });
    }

    if (action === "invoice-status") {
      if (!r.invoice) return fail("Make the invoice first.");
      if (b.status === "sent") { r.invoice.status = "sent"; r.invoice.sentAt = now(); }
      else if (b.status === "paid") { r.invoice.status = "paid"; r.invoice.paidAt = now(); }
      else return fail("Choose sent or paid.");
      await save(redis, r);
      return json({ invoice: r.invoice });
    }

    if (action === "workshop-gallery-add") {
      if (!r.booking) return fail("Book the workshop first.");
      const m = IMAGE.exec(typeof b.image === "string" ? b.image : "");
      if (!m || m[2].length > 200_000) return fail("Send a PNG, JPEG or WebP image under 150 KB.");
      const [n] = await redis([["LLEN", `${K}wgal:${r.id}`]]);
      if (Number(n) >= 30) return fail("A gallery holds up to 30 photos.");
      const photo = random(8);
      await redis([["SET", `${K}wphoto:${photo}`, JSON.stringify({ type: m[1], b64: m[2] })], ["RPUSH", `${K}wgal:${r.id}`, photo]]);
      return json({ photo });
    }

    if (action === "workshop-gallery-remove") {
      const photo = str(b.photo, 32);
      await redis([["LREM", `${K}wgal:${r.id}`, 0, photo], ["DEL", `${K}wphoto:${photo}`]]);
      return json({ ok: true });
    }

    if (action === "workshop-pack") {
      if (!r.booking) return fail("Book the workshop first.");
      if (r.packSent) return fail("The pack has already gone out for this workshop.", 409);
      r.packSent = now();
      await save(redis, r);
      const [emails, walks] = (await redis([["SMEMBERS", `${K}wattend:${r.id}`], ["LRANGE", `${K}wwalk:${r.id}`, 0, -1]])) as string[][];
      const ms = emails?.length ? (await redis(emails.map((e) => ["GET", `${K}m:${e}`]))).map((x) => parse<Member>(x)) : [];
      const people = new Map<string, string>();
      (emails ?? []).forEach((e, i) => people.set(e, ms[i]?.name ?? "there"));
      for (const w of (walks ?? []).map((x) => JSON.parse(x) as { name: string; email: string })) if (w.email && !people.has(w.email)) people.set(w.email, w.name);
      const offs = people.size ? await redis([...people.keys()].map((e) => ["SISMEMBER", `${K}nomail`, e])) : [];
      const note = str(b.note, 2000);
      const bk = r.booking;
      let sent = 0;
      for (const [i, [email, name]] of [...people].entries()) {
        if (offs[i]) continue;
        await ctx.send(email, `Your pack from "${bk.title}"`, mailWrap(`
<p>Hi ${esc(name)},</p>
${note ? `<p>${esc(note).replace(/\n/g, "<br>")}</p>` : `<p>Thank you for coming to <strong>${esc(bk.title)}</strong> with ${esc(r.org)}.</p>`}
${r.materials?.length ? `<p>The slides and handouts:</p><ul>${r.materials.map((x) => `<li><a href="${esc(x.url)}">${esc(x.label)}</a></li>`).join("")}</ul>` : ""}
<p>What next? Keep practising with our <a href="${esc(`${new URL(req.url).origin}/courses`)}">free courses</a>, and share them with your team.</p>`));
        sent++;
      }
      return json({ sent });
    }

    // workshop-invoice
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).flatMap((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const label = str(o.label, 120);
      const amount = Math.round(Number(o.amount) * 100) / 100;
      return label && Number.isFinite(amount) && amount >= 0 ? [{ label, amount }] : [];
    });
    if (!items.length) return fail("Add at least one line with an amount.");
    // The host's chosen add-ons (batch 8) are their own lines, added once however often the invoice is saved.
    const own = items.filter((x) => !x.label.startsWith("Add-on: "));
    items.splice(0, items.length, ...own, ...(r.addons ?? []).map((a) => ({ label: `Add-on: ${a.name}`, amount: a.price })));
    // A promo or sponsor code adds its own negative line (batch 7); the owner's own lines are never negative.
    const off = r.code ? codeLine(r.code, items) : null;
    if (off) items.push(off);
    if (r.code?.kind === "sponsor") r.code.covered = off ? -off.amount : 0;
    const s = await sender();
    if (!s.name || !s.email) return fail("Set the invoice sender's name and email first.");
    const date = new Date(now()).toISOString().slice(0, 10);
    const due = /^\d{4}-\d{2}-\d{2}$/.test(str(b.due, 10)) ? str(b.due, 10) : new Date(now() + 14 * DAY).toISOString().slice(0, 10);
    const payUrl = str(b.payUrl, 500);
    if (payUrl && !/^https:\/\/\S+$/.test(payUrl)) return fail("The payment link must start with https://.");
    const depositUrl = str(b.depositUrl, 500);
    if (depositUrl && !/^https:\/\/\S+$/.test(depositUrl)) return fail("The deposit link must start with https://.");
    const number = r.invoice?.number ?? Number((await redis([["INCR", `${K}winvn`]]))[0]);
    // Re-saving keeps what was already sent or paid.
    const { status, sentAt, paidAt, reminded, paid, reminders } = r.invoice ?? {};
    r.invoice = {
      number, date: r.invoice?.date ?? date, due, currency: str(b.currency, 3).toUpperCase() || s.currency, items,
      ...(payUrl ? { payUrl } : {}), ...(depositUrl ? { depositUrl } : {}), ...(status ? { status } : {}), ...(sentAt ? { sentAt } : {}), ...(paidAt ? { paidAt } : {}), ...(reminded ? { reminded } : {}), ...(paid ? { paid } : {}), ...(reminders ? { reminders } : {}),
    };
    await save(redis, r);
    return json({ invoice: r.invoice, sender: { name: s.name, country: "UAE", email: s.email }, to: { org: r.org, name: r.name, email: r.email } });
  };
}
