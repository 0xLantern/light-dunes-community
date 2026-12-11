// Workshops: the public request form (churches, non-profits, offices ask for a full workshop),
// the owner's inbox, one-time testimonial links for hosts, the public workshops page, and link
// previews for courses and workshops (vercel.json sends preview bots to the "share" action).
// Spec: docs/superpowers/specs/2026-12-06-courses-design.md
// Keys, under community:v1:
//   wreq:<id>      JSON Request;  wreqs  list of ids, newest first (the newest 500)
//   wreqn:<slug>   count of requests naming a course (read by _courses.ts)
//   tlink:<token>  JSON { id, org }, a host's testimonial link (60 days, one use)
//   testi:<id>     JSON Testimonial;  testis  list of ids, newest first
//   wcontent       JSON { intro, formats, past } for the workshops page
//   wphoto:<id>    JSON { type, b64 }, the photo of a past workshop (≤150 KB)
//   wtok:<token>   request id for a host's private link (api/_bookings.ts)
//   wdates         JSON OpenDate[], the owner's open dates (edited in api/_bookings.ts)
//   audiences      JSON { churches, nonprofits, teams } intros for /for/<audience> (api/_outreach.ts)
//   wblack         JSON string[] of YYYY-MM-DD days the owner is away (api/_studio.ts); open dates on them are hidden
import { K, type Deps, type Member } from "./_community.js";
import { readCourse, SLUG } from "./_courses.js";
import { takeCode } from "./_codes.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  ownerEmail?: string;
};
/** A workshop request; the booking fields are filled in by api/_bookings.ts. */
export type WorkshopRequest = {
  id: string; name: string; email: string; phone: string; org: string; orgType: string; city: string; size: number;
  dates: string; format: string; course: string; note: string; status: string; ownerNote: string; at: number;
  /** The host's private link (/workshops/booking?t=). */
  token?: string;
  /** The member code of whoever referred them, credited when booked. */
  ref?: string; credited?: boolean;
  /** One of the owner's open dates (wdates), if they picked one. */
  dateId?: string;
  /** addons: what the owner offered from the catalog (batch 8, api/_ledger.ts); the host's picks go to addons below. */
  proposal?: { format: string; length: string; size: string; price: string; includes: string; acceptedAt?: number; addons?: { id: string; name: string; price: number }[] };
  /** days: the start of each extra day for a multi-day workshop (batch 6). */
  booking?: { title: string; when: number; place: string; prep: string; days?: number[] };
  attendKey?: string;
  materials?: { label: string; url: string }[];
  reminded?: number[];
  /** Set when the request form was filled in Arabic: workshop emails go out in Arabic. */
  lang?: "ar";
  /** api/_hosting.ts: the host's prep form, the invoice, and which timed emails went out. */
  hostPrep?: { room: string; av: string; questions: string; at: number };
  invoice?: {
    number: number; date: string; due: string; currency: string; items: { label: string; amount: number }[];
    status?: "sent" | "paid"; sentAt?: number; paidAt?: number; reminded?: boolean;
    /** The total received so far (deposits and part payments, api/_ops.ts). */
    paid?: number;
    /** A payment page the owner pastes in (batch 6); no payment keys are kept. */
    payUrl?: string;
    /** When the owner sent a reminder by hand (batch 7). */
    reminders?: number[];
    /** A separate link for the deposit (batch 8), for example a Ziina link. */
    depositUrl?: string;
  };
  /** A new date the host asked for, waiting for the owner (api/_bookings.ts). */
  reschedule?: { dateId: string; date: string; slot: string; note: string; at: number };
  afterSent?: boolean; nudged?: boolean; testiAsked?: boolean;
  /** When the resource pack went to everyone who signed in (api/_hosting.ts). */
  packSent?: number;
  /** Batch 7 (api/_codes.ts, api/_deals.ts, api/_care.ts): the promo or sponsor code, access needs, accepted terms,
   * a cancellation, the bundle it counts against, the 30-day follow-up, and the trainer's travel checklist. */
  code?: {
    code: string; kind: "promo" | "sponsor"; percent?: number; amount?: number; sponsor?: { name: string; email: string };
    /** What the sponsor covered on the invoice, and the sponsor invoice it went on. */
    covered?: number; billed?: number;
  };
  access?: string;
  terms?: { name: string; at: number };
  cancel?: { at: number; percent: number; fee: number | null; reason: string };
  bundle?: string;
  followSent?: number;
  trip?: { venue: string; parking: string; contact: string; equipment: string; arrival: string; done: string[] };
  /** Batch 8 (api/_ledger.ts, api/_crew.ts): credit notes, costs, the add-ons the host picked, a co-trainer, homework,
   * the slow-reply nudge, and a host's request to delete their data (and when it was done). */
  credits?: { number: number; date: string; amount: number; reason: string }[];
  costs?: { label: string; amount: number }[];
  addons?: { id: string; name: string; price: number }[];
  cotrainer?: { name: string; email: string; token: string };
  homework?: { text: string; at: number };
  slowNudge?: number;
  eraseAsked?: number;
  erased?: number;
};
type Request_ = WorkshopRequest;
/** Days the owner blocked (batch 6): open dates on them are not offered. */
export async function blackouts(redis: Deps["redis"]): Promise<Set<string>> {
  const [raw] = await redis([["GET", `${K}wblack`]]);
  return new Set(typeof raw === "string" ? (JSON.parse(raw) as string[]) : []);
}
/** An open date for workshops; booked holds the request that took it. */
export type OpenDate = { id: string; date: string; slot: string; booked?: string };
type Testimonial = { id: string; name: string; role: string; org: string; quote: string; rating: number; approved: boolean; at: number };
type Past = { id: string; title: string; org: string; date: string; photo?: boolean };
type Content = { intro: string; formats: { name: string; length: string; detail: string }[]; past: Past[] };

const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const ORG_TYPES = ["church", "nonprofit", "business", "school", "other"];
export const FORMATS = ["in-person", "online", "either"];
export const STATUSES = ["new", "contacted", "booked", "done", "declined", "cancelled"];
const IMAGE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
export const TLINK_SECONDS = 60 * 86400;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ACTIONS = new Set([
  "workshop-request", "workshop-requests", "workshop-request-update", "testimonial-link", "testimonial-form", "testimonial-send",
  "testimonials", "testimonial-review", "workshops-page", "workshop-content-save", "workshop-photo", "workshop-photo-add", "share",
]);
const OWNER = new Set(["workshop-requests", "workshop-request-update", "testimonial-link", "testimonials", "testimonial-review", "workshop-content-save", "workshop-photo-add"]);

export function createWorkshopActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;

  async function content(): Promise<Content> {
    return parse<Content>((await redis([["GET", `${K}wcontent`]]))[0]) ?? { intro: "", formats: [], past: [] };
  }

  async function list<T>(listKey: string, prefix: string, max = 199): Promise<T[]> {
    const [ids] = (await redis([["LRANGE", `${K}${listKey}`, 0, max]])) as string[][];
    if (!ids?.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}${prefix}${id}`]))).map((r) => parse<T>(r)).filter((x): x is T => x !== null);
  }

  async function readBody(req: Request, max = 10_000): Promise<Record<string, unknown> | Response> {
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    try {
      const raw = await req.text();
      if (raw.length > max) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  /** A small page with Open Graph tags, for link-preview bots only (people get the app). */
  async function share(path: string, origin: string): Promise<Response> {
    let title = "Free courses from Light Dunes";
    let description = "Short, free courses for churches, non-profits and teams in the UAE. Try one, then bring a workshop to your team.";
    const course = /^\/courses\/([a-z0-9-]{1,40})/.exec(path)?.[1];
    if (course) {
      const c = await readCourse(redis, course);
      if (c?.published) {
        title = c.title;
        description = c.summary || description;
        // Approved reviews (api/_learning.ts) put the rating in the preview.
        const ok = (parse<{ rating: number; approved: boolean }[]>((await redis([["GET", `${K}crev:${c.slug}`]]))[0]) ?? []).filter((x) => x.approved);
        if (ok.length) description = `★ ${(ok.reduce((n, x) => n + x.rating, 0) / ok.length).toFixed(1)} from ${ok.length} review${ok.length === 1 ? "" : "s"}. ${description}`;
      }
    } else if (/^\/for\/(churches|nonprofits|teams)$/.test(path)) {
      const who = path.slice(5) as "churches" | "nonprofits" | "teams";
      title = { churches: "Free courses for churches", nonprofits: "Free courses for non-profits", teams: "Free courses for teams and offices" }[who];
      description = (parse<Record<string, string>>((await redis([["GET", `${K}audiences`]]))[0]) ?? {})[who] || description;
    } else if (/^\/certificate\/[a-f0-9]{8,32}$/.test(path)) {
      const cert = parse<{ name: string; course: string; kind?: string }>((await redis([["GET", `${K}cert:${path.slice(13)}`]]))[0]);
      if (cert) {
        title = `${cert.name} completed "${cert.course}"`;
        description = `${cert.name} completed the ${cert.kind === "path" ? "learning path" : "course"} "${cert.course}" with Light Dunes. Free courses for churches, non-profits and teams.`;
      }
    } else if (path.startsWith("/workshops")) {
      title = "Workshops for your team";
      description = (await content()).intro || "Hands-on workshops at your church, office or non-profit, from Light Dunes.";
    }
    const url = `${origin}${/^\/[a-z0-9/-]*$/.test(path) ? path : "/courses"}`;
    const meta = (p: string, v: string) => `<meta property="${p}" content="${esc(v)}">`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${meta("og:title", title)}
${meta("og:description", description)}
${meta("og:url", url)}
${meta("og:type", "website")}
${meta("og:site_name", "Light Dunes")}
${meta("og:image", `${origin}/icon-512.png`)}
<meta name="twitter:card" content="summary"></head><body><a href="${esc(url)}">${esc(title)}</a></body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
  }

  return async function workshopActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const url = new URL(req.url);
    const isGet = req.method === "GET";
    if (OWNER.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (action === "share" && isGet) return share(url.searchParams.get("path") ?? "/courses", url.origin);

    if (action === "workshops-page" && isGet) {
      const [c, testis, rawDates, away] = await Promise.all([content(), list<Testimonial>("testis", "testi:"), redis([["GET", `${K}wdates`]]), blackouts(redis)]);
      const today = new Date(now()).toISOString().slice(0, 10);
      const dates = (parse<OpenDate[]>(rawDates[0]) ?? []).filter((d) => !d.booked && d.date >= today && !away.has(d.date)).map((d) => ({ id: d.id, date: d.date, slot: d.slot }));
      return json({
        intro: c.intro, formats: c.formats, dates,
        past: c.past.map((p) => ({ ...p, photo: !!p.photo })),
        testimonials: testis.filter((x) => x.approved).map((x) => ({ id: x.id, name: x.name, role: x.role, org: x.org, quote: x.quote, rating: x.rating })),
      }, 200, "public, max-age=60");
    }

    if (action === "workshop-photo" && isGet) {
      const id = url.searchParams.get("p") ?? "";
      const raw = SLUG.test(id) ? (await redis([["GET", `${K}wphoto:${id}`]]))[0] : null;
      if (typeof raw !== "string") return fail("No such photo.", 404);
      const { type, b64 } = JSON.parse(raw) as { type: string; b64: string };
      return new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { headers: { "content-type": type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } });
    }

    if (action === "testimonial-form" && isGet) {
      const t = url.searchParams.get("t") ?? "";
      const link = /^[a-f0-9]{16,64}$/.test(t) ? parse<{ id: string; org: string }>((await redis([["GET", `${K}tlink:${t}`]]))[0]) : null;
      return link ? json({ org: link.org }) : fail("This link has been used or has expired.", 404);
    }

    if (action === "workshop-requests" && isGet) {
      const items = await list<Request_>("wreqs", "wreq:");
      const slugs = [...new Set(items.map((r) => r.course).filter(Boolean))];
      const titles = new Map((await Promise.all(slugs.map((s) => readCourse(redis, s)))).flatMap((c) => (c ? [[c.slug, c.title] as const] : [])));
      return json({ items: items.map((r) => ({ ...r, note: r.ownerNote, message: r.note, courseTitle: titles.get(r.course) ?? "" })) });
    }

    if (action === "testimonials" && isGet) return json({ items: await list<Testimonial>("testis", "testi:") });
    if (isGet) return fail("Method not allowed.", 405);

    const b = await readBody(req, action === "workshop-photo-add" ? 220_000 : 20_000);
    if (b instanceof Response) return b;

    if (action === "workshop-request") {
      // A filled hidden field means a bot: say thanks and keep nothing.
      if (str(b.website, 200)) return json({ received: true });
      const r: Request_ = {
        id: random(8), name: str(b.name, 80), email: str(b.email, 254).toLowerCase(), phone: str(b.phone, 30), org: str(b.org, 120),
        orgType: ORG_TYPES.includes(str(b.orgType, 20)) ? str(b.orgType, 20) : "other", city: str(b.city, 80),
        size: Math.min(100_000, Math.max(0, Math.round(Number(b.size) || 0))), dates: str(b.dates, 120),
        format: FORMATS.includes(str(b.format, 20)) ? str(b.format, 20) : "either", course: "", note: str(b.note, 1000),
        status: "new", ownerNote: "", at: now(),
      };
      if (r.name.length < 2) return fail("Tell us your name.");
      if (!EMAIL.test(r.email)) return fail("Enter a valid email address.");
      if (r.org.length < 2) return fail("Tell us the name of your church or organisation.");
      if (!(await ctx.limit("community-workshop-request", req, 5, 3600))) return fail("Too many requests. Try again in an hour.", 429);
      const course = await readCourse(redis, str(b.course, 40));
      if (course?.published) r.course = course.slug;
      if (b.lang === "ar") r.lang = "ar";
      const access = str(b.access, 500);
      if (access) r.access = access;
      const code = str(b.code, 20);
      if (code) {
        const bad = await takeCode(redis, r, code, now());
        if (bad) return fail(bad);
      }
      const ref = str(b.ref, 16);
      if (/^[a-f0-9]{8}$/.test(ref) && typeof (await redis([["GET", `${K}code:${ref}`]]))[0] === "string") r.ref = ref;
      const dateId = str(b.dateId, 40);
      const away = await blackouts(redis);
      if (dateId && (parse<OpenDate[]>((await redis([["GET", `${K}wdates`]]))[0]) ?? []).some((d) => d.id === dateId && !d.booked && !away.has(d.date))) r.dateId = dateId;
      r.token = random(16);
      await redis([
        ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)], ["LPUSH", `${K}wreqs`, r.id], ["LTRIM", `${K}wreqs`, 0, 499], ["SET", `${K}wtok:${r.token}`, r.id],
        ...(r.course ? [["INCR", `${K}wreqn:${r.course}`]] : []),
      ]);
      if (ctx.ownerEmail) {
        const row = (k: string, v: string | number) => (v ? `<tr><td style="color:#6a6a6a;padding-right:12px">${k}</td><td>${esc(String(v))}</td></tr>` : "");
        await ctx.send(ctx.ownerEmail, `Workshop request from ${r.org}`, `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#3B2A1D;max-width:560px">
<p>A new workshop request came in.</p>
<table>${row("Organisation", r.org)}${row("Type", r.orgType)}${row("City", r.city)}${row("Group size", r.size)}${row("Dates", r.dates)}${row("Format", r.format)}${row("Course", course?.title ?? "")}${row("Name", r.name)}${row("Email", r.email)}${row("Phone", r.phone)}</table>
${r.note ? `<p>${esc(r.note).replace(/\n/g, "<br>")}</p>` : ""}
<p>Open /admin to reply and track it.</p></div>`);
      }
      return json({ received: true });
    }

    if (action === "workshop-request-update") {
      const id = str(b.id, 32);
      const r = parse<Request_>((await redis([["GET", `${K}wreq:${id}`]]))[0]);
      if (!r) return fail("No such request.", 404);
      if (b.status !== undefined) {
        if (!STATUSES.includes(str(b.status, 20))) return fail("Pick a status.");
        r.status = str(b.status, 20);
      }
      if (typeof b.note === "string") r.ownerNote = str(b.note, 2000);
      await redis([["SET", `${K}wreq:${id}`, JSON.stringify(r)]]);
      return json({ ok: true });
    }

    if (action === "testimonial-link") {
      const r = parse<Request_>((await redis([["GET", `${K}wreq:${str(b.id, 32)}`]]))[0]);
      if (!r) return fail("No such request.", 404);
      const t = random(16);
      await redis([["SET", `${K}tlink:${t}`, JSON.stringify({ id: r.id, org: r.org }), "EX", TLINK_SECONDS]]);
      return json({ url: `${url.origin}/workshops/thanks?t=${t}` });
    }

    if (action === "testimonial-send") {
      const t = str(b.t, 64);
      const link = /^[a-f0-9]{16,64}$/.test(t) ? parse<{ id: string; org: string }>((await redis([["GET", `${K}tlink:${t}`]]))[0]) : null;
      if (!link) return fail("This link has been used or has expired.", 404);
      const x: Testimonial = {
        id: random(8), name: str(b.name, 80), role: str(b.role, 80), org: link.org, quote: str(b.quote, 600),
        rating: Math.min(5, Math.max(1, Math.round(Number(b.rating) || 5))), approved: false, at: now(),
      };
      if (x.name.length < 2 || x.quote.length < 5) return fail("Add your name and a few words about the workshop.");
      await redis([["SET", `${K}testi:${x.id}`, JSON.stringify(x)], ["LPUSH", `${K}testis`, x.id], ["DEL", `${K}tlink:${t}`]]);
      return json({ received: true });
    }

    if (action === "testimonial-review") {
      const id = str(b.id, 32);
      const x = parse<Testimonial>((await redis([["GET", `${K}testi:${id}`]]))[0]);
      if (!x) return fail("No such testimonial.", 404);
      if (b.approve === true) await redis([["SET", `${K}testi:${id}`, JSON.stringify({ ...x, approved: true })]]);
      else await redis([["DEL", `${K}testi:${id}`], ["LREM", `${K}testis`, 0, id]]);
      return json({ ok: true });
    }

    if (action === "workshop-content-save") {
      const formats = (Array.isArray(b.formats) ? b.formats : []).slice(0, 6).map((f) => {
        const o = (f ?? {}) as Record<string, unknown>;
        return { name: str(o.name, 60), length: str(o.length, 40), detail: str(o.detail, 400) };
      }).filter((f) => f.name);
      const had = new Map((await content()).past.map((p) => [p.id, !!p.photo]));
      const past: Past[] = (Array.isArray(b.past) ? b.past : []).slice(0, 24).map((p) => {
        const o = (p ?? {}) as Record<string, unknown>;
        const id = SLUG.test(str(o.id, 40)) ? str(o.id, 40) : random(4);
        return { id, title: str(o.title, 100), org: str(o.org, 100), date: str(o.date, 20), photo: had.get(id) ?? false };
      }).filter((p) => p.title);
      // Photos of workshops taken off the page go too.
      const gone = [...had.keys()].filter((id) => !past.some((p) => p.id === id));
      const c: Content = { intro: str(b.intro, 1500), formats, past };
      await redis([["SET", `${K}wcontent`, JSON.stringify(c)], ...gone.map((id) => ["DEL", `${K}wphoto:${id}`])]);
      return json({ content: c });
    }

    // workshop-photo-add
    const id = str(b.id, 40);
    const c = await content();
    const past = c.past.find((p) => p.id === id);
    if (!past) return fail("Save the workshop first, then add its photo.", 404);
    const m = IMAGE.exec(typeof b.image === "string" ? b.image : "");
    if (!m || m[2].length > 200_000) return fail("Send a PNG, JPEG or WebP image under 150 KB.");
    past.photo = true;
    await redis([["SET", `${K}wphoto:${id}`, JSON.stringify({ type: m[1], b64: m[2] })], ["SET", `${K}wcontent`, JSON.stringify(c)]]);
    return json({ ok: true });
  };
}
