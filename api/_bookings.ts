// From request to finished workshop: open dates, the proposal a host accepts, the booking and its
// reminders, door sign-in by QR code, attendee feedback, materials, and certificates.
// Spec: docs/superpowers/specs/2026-12-06-workshops-2-design.md
// Keys, under community:v1:
//   wreq:<id> / wtok:<token> / wdates   see api/_workshops.ts (the request record grows here)
//   wattend:<id>   set of member emails signed in at the workshop
//   wfb:<id>       list of JSON Feedback;  wfbby:<id>  set of emails who gave feedback
//   wcert:<id>     set of emails already given a certificate for the workshop
//   cert:<id>      shared with api/_courses.ts (same certificate page)
//   wcertid:<id>:<email>  that attendee's certificate id (for the after-workshop email, api/_hosting.ts)
//   wpre:<id> / wwalk:<id>  pre-survey answers and walk-ins (written by api/_hosting.ts)
//   wattendd:<id>:<day>  set of emails signed in on that day of a multi-day workshop (batch 6)
//   wacc:<id>      list of JSON { name, text }: access needs given at the door or in the pre-workshop survey (batch 7)
//   wterms / wcancel / wbundles   read here for the host page (written by api/_deals.ts)
import { K, notify, type Cmd, type Deps, type Member } from "./_community.js";
import { blackouts, TLINK_SECONDS, type OpenDate, type WorkshopRequest } from "./_workshops.js";
import { depositInfo, type Addon } from "./_ledger.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  ownerEmail?: string;
};
/** level: how confident they feel now, 1–5 (batch 6), set against the pre-survey. */
type Feedback = { rating: number; useful: string; improve: string; at: number; level?: number };
type InvoiceSender = { name: string; email: string; currency: string };
const avg = (ns: number[]) => (ns.length ? Math.round((ns.reduce((n, v) => n + v, 0) / ns.length) * 10) / 10 : null);
/** Which day of a multi-day workshop it is: the last day that starts within the next 12 hours. */
export const dayIndex = (b: { when: number; days?: number[] }, at: number) =>
  [b.when, ...(b.days ?? [])].reduce((i, start, n) => (start <= at + 12 * 3600_000 ? n : i), 0);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const HEX = /^[a-f0-9]{8,64}$/;
const REFERRAL_POINTS = 50;
export const CHECKLIST = ["A room with seats for everyone", "A screen or projector with HDMI", "Wi-Fi the group can join", "A list of who is coming"];

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const mailWrap = (body: string) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#3B2A1D;max-width:560px">${body}<p style="font-family:Georgia,serif;font-style:italic;color:#9A5222">Light Dunes</p></div>`;
const whenText = (ms: number, ar = false) => new Date(ms).toLocaleString(ar ? "ar-AE" : "en-GB", { timeZone: "Asia/Dubai", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) + (ar ? " (بتوقيت الإمارات)" : " (UAE time)");
const CHECKLIST_AR = ["قاعة تتسع لجميع الحضور", "شاشة أو جهاز عرض بمنفذ HDMI", "شبكة Wi-Fi يمكن للمجموعة استخدامها", "قائمة بأسماء الحضور"];
/** Arabic emails read right to left. */
export const rtl = (html: string) => `<div dir="rtl" style="text-align:right">${html}</div>`;
const hostUrl = (origin: string, r: WorkshopRequest) => `${origin}/workshops/booking?t=${r.token}${r.lang === "ar" ? "&lang=ar" : ""}`;

async function getRequest(redis: Deps["redis"], id: string): Promise<WorkshopRequest | null> {
  return HEX.test(id) ? parse<WorkshopRequest>((await redis([["GET", `${K}wreq:${id}`]]))[0]) : null;
}
const saveRequest = (redis: Deps["redis"], r: WorkshopRequest) => redis([["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);

/** Sends the host reminders that are due (3 days and 1 day before), each once. Run by workshop-tick. */
export async function sendReminders(ctx: Deps, origin: string): Promise<number> {
  const now = (ctx.now ?? Date.now)();
  const [ids] = (await ctx.redis([["LRANGE", `${K}wreqs`, 0, -1]])) as string[][];
  if (!ids?.length) return 0;
  const rs = (await ctx.redis(ids.map((id) => ["GET", `${K}wreq:${id}`]))).map((r) => parse<WorkshopRequest>(r));
  let sent = 0;
  for (const r of rs) {
    if (!r?.booking || r.status !== "booked" || r.booking.when <= now) continue;
    const days = [1, 3].find((d) => r.booking!.when - now <= d * 86_400_000 && !(r.reminded ?? []).includes(d));
    if (!days) continue;
    // A 1-day reminder also covers the 3-day one, so a late run never sends two at once.
    r.reminded = [...new Set([...(r.reminded ?? []), days, ...(days === 1 ? [3] : [])])];
    await saveRequest(ctx.redis, r);
    if (r.lang === "ar") {
      await ctx.send(r.email, `تذكير: ورشتك ${days === 1 ? "غداً" : "بعد 3 أيام"}`, mailWrap(rtl(`
<p>مرحباً ${esc(r.name)}،</p>
<p>نذكّرك بأن <strong>${esc(r.booking.title)}</strong> ستُعقد ${esc(whenText(r.booking.when, true))} في ${esc(r.booking.place)}.</p>
<p>يرجى تجهيز ما يلي:</p><ul>${CHECKLIST_AR.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
${r.booking.prep ? `<p>${esc(r.booking.prep).replace(/\n/g, "<br>")}</p>` : ""}
<p><a href="${esc(hostUrl(origin, r))}">صفحة الحجز</a> فيها التفاصيل ورمز تسجيل الحضور.</p>`)));
      sent++;
      continue;
    }
    await ctx.send(r.email, `Reminder: your workshop ${days === 1 ? "is tomorrow" : "is in 3 days"}`, mailWrap(`
<p>Hi ${esc(r.name)},</p>
<p>A reminder that <strong>${esc(r.booking.title)}</strong> is on ${esc(whenText(r.booking.when))} at ${esc(r.booking.place)}.</p>
<p>Please have ready:</p><ul>${CHECKLIST.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
${r.booking.prep ? `<p>${esc(r.booking.prep).replace(/\n/g, "<br>")}</p>` : ""}
<p><a href="${esc(hostUrl(origin, r))}">Your booking page</a> has the details and the sign-in code for the door.</p>`));
    sent++;
  }
  return sent;
}

const ACTIONS = new Set([
  "wdates", "wdates-save", "proposal-save", "proposal-accept", "booking", "workshop-book", "workshop-materials-save",
  "workshop-certs", "workshop-detail", "attend", "workshop-feedback", "booking-reschedule", "reschedule-decide", "testimonial-request",
]);
const OWNER = new Set([
  "wdates", "wdates-save", "proposal-save", "workshop-book", "workshop-materials-save", "workshop-certs", "workshop-detail", "reschedule-decide", "testimonial-request",
]);
/** An open date's start: 14:00 UAE for an afternoon slot, otherwise 09:00 UAE (UTC+4). */
const slotStart = (date: string, slot: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d, /afternoon/i.test(slot) ? 10 : 5);
};

export function createBookingActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;

  async function byToken(t: string): Promise<WorkshopRequest | null> {
    if (!HEX.test(t)) return null;
    const [id] = await redis([["GET", `${K}wtok:${t}`]]);
    return typeof id === "string" ? getRequest(redis, id) : null;
  }
  /** Older requests have no host token yet; give them one. */
  async function ensureToken(r: WorkshopRequest): Promise<void> {
    if (r.token) return;
    r.token = random(16);
    await redis([["SET", `${K}wtok:${r.token}`, r.id]]);
  }
  /** The host's other booked workshops (same email): what, when, the invoice and the feedback score. */
  async function history(r: WorkshopRequest) {
    const [ids] = (await redis([["LRANGE", `${K}wreqs`, 0, -1]])) as string[][];
    const others = (ids?.length ? (await redis(ids.map((id) => ["GET", `${K}wreq:${id}`]))).map((x) => parse<WorkshopRequest>(x)) : [])
      .filter((x): x is WorkshopRequest => !!x?.booking && x.id !== r.id && x.email.toLowerCase() === r.email.toLowerCase());
    const fbs = others.length ? ((await redis(others.map((x) => ["LRANGE", `${K}wfb:${x.id}`, 0, -1]))) as string[][]) : [];
    return others.sort((a, z) => z.booking!.when - a.booking!.when).map((x) => {
      const rs = (fbs[others.indexOf(x)] ?? []).map((f) => (JSON.parse(f) as Feedback).rating);
      return {
        title: x.booking!.title, when: x.booking!.when,
        invoice: x.invoice ? { number: x.invoice.number, total: x.invoice.items.reduce((n, i) => n + i.amount, 0), currency: x.invoice.currency, status: x.invoice.status ?? null } : null,
        feedback: rs.length ? Math.round((rs.reduce((n, v) => n + v, 0) / rs.length) * 10) / 10 : null,
      };
    });
  }

  /** Emails the host the one-time testimonial link, once per request. */
  async function askTestimonial(r: WorkshopRequest, origin: string) {
    r.testiAsked = true;
    const t = random(16);
    await redis([["SET", `${K}tlink:${t}`, JSON.stringify({ id: r.id, org: r.org }), "EX", TLINK_SECONDS], ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
    await ctx.send(r.email, `How was the workshop at ${r.org}?`, mailWrap(`
<p>Hi ${esc(r.name)},</p>
<p>Thank you for hosting <strong>${esc(r.booking?.title ?? "the workshop")}</strong>.</p>
<p>Would you share a few words about it? It takes a minute and helps other teams decide.</p>
<p><a href="${esc(`${origin}/workshops/thanks?t=${t}`)}">Write a short testimonial</a></p>`));
  }
  const openDates = async () => {
    const today = new Date(now()).toISOString().slice(0, 10);
    const away = await blackouts(redis);
    return (parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? []).filter((d) => !d.booked && d.date >= today && !away.has(d.date));
  };
  /** Pre-survey confidence against the confidence given with the feedback. */
  async function beforeAfter(id: string) {
    const [pres, fbs] = (await redis([["LRANGE", `${K}wpre:${id}`, 0, -1], ["LRANGE", `${K}wfb:${id}`, 0, -1]])) as string[][];
    const after = (fbs ?? []).flatMap((f) => { const l = (JSON.parse(f) as Feedback).level; return l ? [l] : []; });
    return { before: avg((pres ?? []).map((x) => (JSON.parse(x) as { level: number }).level)), after: avg(after), answers: after.length };
  }

  /** Batch 7: the owner's terms, cancellation tiers and the host's bundle, for the host page. */
  async function hostExtras(r: WorkshopRequest) {
    const [rawT, rawC, ids] = await redis([["GET", `${K}wterms`], ["GET", `${K}wcancel`], ["LRANGE", `${K}wbundles`, 0, -1]]);
    const bs = (ids as string[])?.length ? (await redis((ids as string[]).map((id) => ["GET", `${K}wbundle:${id}`]))).flatMap((x) => (typeof x === "string" ? [JSON.parse(x) as { id: string; name: string; email: string; size: number; uses: string[] }] : [])) : [];
    const bundle = bs.find((x) => x.uses.includes(r.id)) ?? bs.find((x) => x.email.toLowerCase() === r.email.toLowerCase() && x.uses.length < x.size);
    return {
      terms: parse<{ text: string }>(rawT)?.text || null,
      policy: parse<{ tiers: { days: number; percent: number }[] }>(rawC)?.tiers ?? [],
      bundle: bundle ? { name: bundle.name, size: bundle.size, used: bundle.uses.length } : null,
    };
  }

  async function attendable(id: string, k: string): Promise<WorkshopRequest | null> {
    const r = await getRequest(redis, id);
    return r?.booking && r.attendKey && HEX.test(k) && k === r.attendKey ? r : null;
  }

  return async function bookingActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const url = new URL(req.url);
    if (OWNER.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (req.method === "GET") {
      if (action === "wdates") return json({ items: parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? [] });
      if (action === "booking") {
        const r = await byToken(url.searchParams.get("t") ?? "");
        if (!r) return fail("This link doesn't work. Ask us for a new one.", 404);
        return json({
          org: r.org, name: r.name, status: r.status, proposal: r.proposal ?? null, booking: r.booking ?? null, checklist: url.searchParams.get("lang") === "ar" ? CHECKLIST_AR : CHECKLIST,
          hostPrep: r.hostPrep ?? null, lang: r.lang ?? "en", history: await history(r),
          // The invoice for the host's own print page; the sender block is name, UAE and email only.
          invoice: r.invoice ?? null,
          sender: r.invoice ? (({ name, email }) => ({ name, country: "United Arab Emirates", email }))(parse<InvoiceSender>((await redis([["GET", `${K}invset`]]))[0]) ?? { name: "", email: "", currency: "" }) : null,
          progress: r.booking ? await beforeAfter(r.id) : null,
          openDates: r.booking ? (await openDates()).map((d) => ({ id: d.id, date: d.date, slot: d.slot })) : [], reschedule: r.reschedule ?? null,
          attendUrl: r.booking && r.attendKey ? `${url.origin}/workshops/attend/${r.id}?k=${r.attendKey}` : null,
          ...(await hostExtras(r)), termsAccepted: r.terms ?? null, cancel: r.cancel ?? null,
          code: r.code ? { code: r.code.code, kind: r.code.kind, sponsor: r.code.sponsor?.name ?? null } : null,
          surveyUrl: r.booking && r.attendKey && r.booking.when > now() && r.status === "booked" ? `${url.origin}/workshops/survey/${r.id}?k=${r.attendKey}` : null,
          credits: r.credits ?? [], deposit: await depositInfo(redis, r), addons: r.addons ?? [], eraseAsked: r.eraseAsked ?? null,
        });
      }
      if (action === "attend") {
        const r = await attendable(url.searchParams.get("id") ?? "", url.searchParams.get("k") ?? "");
        if (!r?.booking) return fail("This sign-in code doesn't work.", 404);
        const me = await ctx.member(req);
        const [present, gave, pre, hw] = me
          ? await redis([["SISMEMBER", `${K}wattend:${r.id}`, me.email], ["SISMEMBER", `${K}wfbby:${r.id}`, me.email], ["SISMEMBER", `${K}wpreby:${r.id}`, me.email], ["SISMEMBER", `${K}whwby:${r.id}`, me.email]])
          : [0, 0, 0, 0];
        const [photos] = present ? ((await redis([["LRANGE", `${K}wgal:${r.id}`, 0, -1]])) as string[][]) : [[]];
        return json({
          title: r.booking.title, org: r.org, when: r.booking.when, place: r.booking.place, signedIn: !!me, present: !!present,
          materials: present ? r.materials ?? [] : [], feedbackGiven: !!gave, canFeedback: !!present && now() >= r.booking.when, presurveyGiven: !!pre, photos: photos ?? [],
          // Homework shows once the workshop has started, to people who signed in (batch 8, api/_crew.ts).
          homework: present && r.homework && now() >= r.booking.when ? { text: r.homework.text, given: !!hw } : null,
        });
      }
      if (action !== "workshop-detail") return fail("Method not allowed.", 405);
      const id = url.searchParams.get("id") ?? "";
      if (!HEX.test(id)) return fail("No such workshop.", 404);
      const [emails, fbs, pres, walks, photos, accs, survs] = (await redis([
        ["SMEMBERS", `${K}wattend:${id}`], ["LRANGE", `${K}wfb:${id}`, 0, -1], ["LRANGE", `${K}wpre:${id}`, 0, -1], ["LRANGE", `${K}wwalk:${id}`, 0, -1],
        ["LRANGE", `${K}wgal:${id}`, 0, -1], ["LRANGE", `${K}wacc:${id}`, 0, -1], ["LRANGE", `${K}wsurv:${id}`, 0, -1],
      ])) as string[][];
      const pre = (pres ?? []).map((x) => JSON.parse(x) as { level: number; hope: string });
      const ms = emails?.length ? (await redis(emails.map((e) => ["GET", `${K}m:${e}`]))).map((r) => parse<Member>(r)) : [];
      const feedback = (fbs ?? []).map((f) => JSON.parse(f) as Feedback);
      const average = feedback.length ? Math.round((feedback.reduce((n, f) => n + f.rating, 0) / feedback.length) * 10) / 10 : null;
      const req_ = await getRequest(redis, id);
      const asked = req_?.testiAsked;
      const extra = req_?.booking?.days ?? [];
      const perDay = extra.length ? (await redis([0, ...extra.map((_, i) => i + 1)].map((d) => ["SCARD", `${K}wattendd:${id}:${d}`]))).map(Number) : [];
      return json({
        attendees: ms.flatMap((m) => (m ? [{ name: m.name, email: m.email }] : [])).sort((a, b) => a.name.localeCompare(b.name)),
        feedback: { count: feedback.length, average, answers: feedback.map((f) => ({ rating: f.rating, useful: f.useful, improve: f.improve })) },
        presurvey: { count: pre.length, level: pre.length ? Math.round((pre.reduce((n, x) => n + x.level, 0) / pre.length) * 10) / 10 : null, hopes: pre.map((x) => x.hope).filter(Boolean) },
        walkins: (walks ?? []).map((x) => JSON.parse(x) as { name: string; email: string }),
        photos: photos ?? [],
        // Good feedback (3+ answers, 4+ average): offer to ask the host for a testimonial. The owner confirms.
        testimonialReady: !asked && feedback.length >= 3 && (average ?? 0) >= 4,
        ...(await beforeAfter(id)), perDay,
        experiences: (survs ?? []).flatMap((x) => { const e = (JSON.parse(x) as { experience: string }).experience; return e ? [e] : []; }),
        access: [...(req_?.access ? [{ name: `${req_.name} (host)`, text: req_.access }] : []), ...(accs ?? []).map((x) => JSON.parse(x) as { name: string; text: string })],
      });
    }

    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 20_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "wdates-save") {
      const old = new Map((parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? []).map((d) => [d.id, d]));
      const dates: OpenDate[] = (Array.isArray(b.dates) ? b.dates : []).slice(0, 60).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const date = str(o.date, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
        const given = str(o.id, 32);
        const prev = old.get(given);
        return [{ id: prev ? given : random(4), date, slot: str(o.slot, 40) || "full day", ...(prev?.booked ? { booked: prev.booked } : {}) }];
      }).sort((a, z) => a.date.localeCompare(z.date));
      await redis([["SET", `${K}wdates`, JSON.stringify(dates)]]);
      return json({ items: dates });
    }

    if (action === "proposal-accept") {
      const r = await byToken(str(b.t, 64));
      if (!r?.proposal) return fail("There's no proposal to accept yet.", 404);
      if (!r.proposal.acceptedAt) {
        // With terms set (batch 7), the host ticks them and types their name.
        const terms = parse<{ text: string }>((await redis([["GET", `${K}wterms`]]))[0])?.text;
        if (terms) {
          const signer = str(b.name, 80);
          if (b.agree !== true || signer.length < 2) return fail("Tick that you agree to the terms and type your name.");
          r.terms = { name: signer, at: now() };
        }
        r.proposal.acceptedAt = now();
        const picked = new Set((Array.isArray(b.addons) ? b.addons : []).map((x) => str(x, 32)));
        const addons = (r.proposal.addons ?? []).filter((a) => picked.has(a.id));
        if (addons.length) r.addons = addons;
        await saveRequest(redis, r);
        if (ctx.ownerEmail) await ctx.send(ctx.ownerEmail, `${r.org} accepted your proposal`, mailWrap(`<p>${esc(r.name)} at ${esc(r.org)} accepted the proposal (${esc(r.proposal.format)}, ${esc(r.proposal.price)}).</p><p>Open /admin to book the date.</p>`));
      }
      return json({ ok: true });
    }

    if (action === "booking-reschedule") {
      const r = await byToken(str(b.t, 64));
      if (!r?.booking) return fail("This link doesn't work.", 404);
      const d = (await openDates()).find((x) => x.id === str(b.dateId, 32));
      if (!d) return fail("That date isn't open any more. Pick another.", 409);
      r.reschedule = { dateId: d.id, date: d.date, slot: d.slot, note: str(b.note, 500), at: now() };
      await saveRequest(redis, r);
      if (ctx.ownerEmail) await ctx.send(ctx.ownerEmail, `${r.org} asked to move their workshop`, mailWrap(`<p>${esc(r.name)} at ${esc(r.org)} asked to move "${esc(r.booking.title)}" to ${esc(d.date)} (${esc(d.slot)}).</p>
${r.reschedule.note ? `<p>“${esc(r.reschedule.note)}”</p>` : ""}<p>Open /admin to approve or decline.</p>`));
      return json({ reschedule: r.reschedule });
    }

    if (action === "attend" || action === "workshop-feedback") {
      const me = await ctx.member(req);
      if (!me) return fail("Sign in first.", 401);
      const r = await attendable(str(b.id, 32), str(b.k, 64));
      if (!r?.booking) return fail("This sign-in code doesn't work.", 404);
      if (action === "attend") {
        const [first] = await redis([["SADD", `${K}wattend:${r.id}`, me.email], ["SADD", `${K}wattendd:${r.id}:${dayIndex(r.booking, now())}`, me.email]]);
        const access = str(b.access, 500);
        if (first && access) await redis([["RPUSH", `${K}wacc:${r.id}`, JSON.stringify({ name: me.name, text: access })]]);
        return json({ present: true });
      }
      const [present] = await redis([["SISMEMBER", `${K}wattend:${r.id}`, me.email]]);
      if (!present) return fail("Only people who signed in at the workshop can give feedback.", 403);
      const [first] = await redis([["SADD", `${K}wfbby:${r.id}`, me.email]]);
      if (!first) return fail("You've already sent feedback. Thank you!", 409);
      const f: Feedback = { rating: Math.min(5, Math.max(1, Math.round(Number(b.rating) || 5))), useful: str(b.useful, 500), improve: str(b.improve, 500), at: now() };
      const level = Math.round(Number(b.level));
      if (level >= 1 && level <= 5) f.level = level;
      await redis([["RPUSH", `${K}wfb:${r.id}`, JSON.stringify(f)]]);
      return json({ ok: true });
    }

    // Owner actions on one request.
    const r = await getRequest(redis, str(b.id, 32));
    if (!r) return fail("No such request.", 404);

    if (action === "testimonial-request") {
      if (!r.booking) return fail("Book the workshop first.");
      if (r.testiAsked) return fail("You've already asked this host.", 409);
      await askTestimonial(r, url.origin);
      return json({ ok: true });
    }

    if (action === "reschedule-decide") {
      const rs = r.reschedule;
      if (!rs || !r.booking) return fail("There's no request to move this workshop.", 404);
      delete r.reschedule;
      // shortcut: these two emails are English only, even for hosts who booked in Arabic.
      if (b.approve !== true) {
        await saveRequest(redis, r);
        await ctx.send(r.email, `About moving "${r.booking.title}"`, mailWrap(`<p>Hi ${esc(r.name)},</p><p>Sorry, we can't move the workshop to ${esc(rs.date)}. It stays on ${esc(whenText(r.booking.when))}. Reply to this email and we'll find another date together.</p>`));
        return json({ approved: false });
      }
      const dates = parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? [];
      const d = dates.find((x) => x.id === rs.dateId);
      if (!d || d.booked) { await saveRequest(redis, r); return fail("That date has been taken since. Ask the host to pick another.", 409); }
      for (const x of dates) if (x.booked === r.id) delete x.booked;
      d.booked = r.id;
      r.dateId = d.id;
      r.booking.when = slotStart(d.date, d.slot);
      r.reminded = [];
      await redis([["SET", `${K}wdates`, JSON.stringify(dates)], ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
      await ctx.send(r.email, `Moved: ${r.booking.title}`, mailWrap(`<p>Hi ${esc(r.name)},</p><p>Done. <strong>${esc(r.booking.title)}</strong> is now on ${esc(whenText(r.booking.when))}.</p>
<p><a href="${esc(hostUrl(url.origin, r))}">Open your booking page</a> to update your calendar.</p>`));
      return json({ approved: true, when: r.booking.when });
    }

    if (action === "proposal-save") {
      await ensureToken(r);
      // Offered add-ons are copied from the catalog, so a later price change doesn't touch this proposal.
      const offered = new Set((Array.isArray(b.addons) ? b.addons : []).map((x) => str(x, 32)));
      const catalog = parse<{ items: Addon[] }>((await redis([["GET", `${K}waddons`]]))[0])?.items ?? [];
      const addons = catalog.filter((a) => offered.has(a.id));
      r.proposal = {
        format: str(b.format, 80), length: str(b.length, 40), size: str(b.size, 40), price: str(b.price, 60) || "Free", includes: str(b.includes, 1000),
        ...(addons.length ? { addons } : {}),
      };
      delete r.addons;
      if (r.status === "new") r.status = "contacted";
      await saveRequest(redis, r);
      return json({ url: hostUrl(url.origin, r) });
    }

    if (action === "workshop-book") {
      const when = Number(b.when);
      const title = str(b.title, 100);
      if (!Number.isFinite(when) || when < 1e12) return fail("Pick the date and time.");
      if (title.length < 2) return fail("Give the workshop a title.");
      await ensureToken(r);
      const first = r.status !== "booked" || !r.booking;
      r.status = "booked";
      // A multi-day workshop: up to 4 more days, each after the one before.
      const days = (Array.isArray(b.days) ? b.days : []).map(Number).filter((d) => Number.isFinite(d) && d > when).sort((x, y) => x - y).slice(0, 4);
      r.booking = { title, when, place: str(b.place, 200), prep: str(b.prep, 1000), ...(days.length ? { days } : {}) };
      r.attendKey ??= random(8);
      // A moved date gets fresh reminders.
      r.reminded = [];
      const cmds: Cmd[] = [];
      if (r.dateId) {
        const dates = parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? [];
        const d = dates.find((x) => x.id === r.dateId);
        if (d && !d.booked) { d.booked = r.id; cmds.push(["SET", `${K}wdates`, JSON.stringify(dates)]); }
      }
      if (first && r.course) cmds.push(["INCR", `${K}wbooked:${r.course}`]);
      if (r.ref && !r.credited) {
        const [email] = await redis([["GET", `${K}code:${r.ref}`]]);
        if (typeof email === "string") {
          r.credited = true;
          cmds.push(["ZINCRBY", `${K}pts`, REFERRAL_POINTS, email]);
          await notify(redis, email, { kind: "referral", text: `${r.org} booked a workshop through your link. +${REFERRAL_POINTS} points, thank you!`, href: "/workspace/leaderboard" }, random(8), now());
        }
      }
      await redis([...cmds, ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
      if (r.lang === "ar") {
        await ctx.send(r.email, first ? `تم حجز ورشتك: ${title}` : `تحديث: ${title}`, mailWrap(rtl(`
<p>مرحباً ${esc(r.name)}،</p>
<p>${first ? "تم حجز ورشتك." : "قمنا بتحديث حجزك."}</p>
<p><strong>${esc(title)}</strong><br>${esc(whenText(when, true))}<br>${esc(r.booking.place)}</p>
${r.booking.prep ? `<p>${esc(r.booking.prep).replace(/\n/g, "<br>")}</p>` : ""}
<p><a href="${esc(hostUrl(url.origin, r))}">افتح صفحة الحجز</a> لإضافة الموعد إلى تقويمك، ورؤية قائمة التجهيز، والحصول على رمز تسجيل الحضور.</p>`)));
        return json({ url: hostUrl(url.origin, r) });
      }
      await ctx.send(r.email, first ? `Your workshop is booked: ${title}` : `Updated: ${title}`, mailWrap(`
<p>Hi ${esc(r.name)},</p>
<p>${first ? "Your workshop is booked." : "We've updated your booking."}</p>
<p><strong>${esc(title)}</strong><br>${esc(whenText(when))}<br>${esc(r.booking.place)}</p>
${r.booking.prep ? `<p>${esc(r.booking.prep).replace(/\n/g, "<br>")}</p>` : ""}
<p><a href="${esc(hostUrl(url.origin, r))}">Open your booking page</a> to add it to your calendar, see the checklist, and get the sign-in code for the door.</p>`));
      return json({ url: hostUrl(url.origin, r) });
    }

    if (action === "workshop-materials-save") {
      r.materials = (Array.isArray(b.materials) ? b.materials : []).slice(0, 20).flatMap((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const label = str(o.label, 80);
        const link = str(o.url, 500);
        return label && /^https:\/\/\S+$/.test(link) ? [{ label, url: link }] : [];
      });
      await saveRequest(redis, r);
      return json({ materials: r.materials });
    }

    // workshop-certs
    if (!r.booking) return fail("Book the workshop first.");
    let [emails] = (await redis([["SMEMBERS", `${K}wattend:${r.id}`]])) as string[][];
    // A multi-day workshop: only people signed in on every day.
    const nDays = 1 + (r.booking.days?.length ?? 0);
    if (nDays > 1) {
      const sets = (await redis(Array.from({ length: nDays }, (_, d) => ["SMEMBERS", `${K}wattendd:${r.id}:${d}`]))) as string[][];
      emails = (emails ?? []).filter((e) => sets.every((s) => s.includes(e)));
    }
    let issued = 0;
    for (const email of emails ?? []) {
      const [fresh] = await redis([["SADD", `${K}wcert:${r.id}`, email]]);
      if (!fresh) continue;
      const m = parse<Member>((await redis([["GET", `${K}m:${email}`]]))[0]);
      const id = random(8);
      await redis([
        ["SET", `${K}cert:${id}`, JSON.stringify({ name: m?.name ?? "A participant", course: r.booking.title, slug: "", at: r.booking.when })],
        ["SET", `${K}wcertid:${r.id}:${email}`, id],
      ]);
      await notify(redis, email, { kind: "course", text: `Your certificate for "${r.booking.title}" is ready.`, href: `/certificate/${id}` }, random(8), now());
      issued++;
    }
    // The first round of certificates also asks the host for a testimonial (same link as /admin gives).
    if (issued && !r.testiAsked) await askTestimonial(r, url.origin);
    return json({ issued });
  };
}
