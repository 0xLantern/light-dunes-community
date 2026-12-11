// Batch 6 owner and public tools: blackout days, the no-show report, the yearly host impact email,
// the public trainer page, revoking a certificate, the owner's email wording, and admin search.
// Spec: docs/superpowers/specs/2026-12-06-workshops-6-design.md
// Keys, under community:v1:
//   wblack          JSON string[] of YYYY-MM-DD days the owner is away (read by blackouts() in api/_workshops.ts)
//   trainer         JSON { name, bio } for /trainer
//   impsent:<year>  set of host emails already sent that year's impact summary
//   mailtext        JSON { reminder, feedback, waitlist } (used by mailText() in api/_sessions.ts)
// Reads wreq:* (api/_workshops.ts), psess / psrsvpl / pspresent / psfbl (api/_sessions.ts), wattend / wwalk / wfb / wcert (api/_bookings.ts), cert:<id>.
import { K, type Deps, type Member } from "./_community.js";
import { mailWrap } from "./_bookings.js";
import { requests } from "./_hosting.js";
import { MAIL_TEXTS, noShows, type MailKey } from "./_sessions.js";
import type { WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null>; isOwner: (req: Request) => Promise<boolean> };
type Session = { id: string; title: string; when: number; seats: number; published: boolean };
type Testimonial = { id: string; name: string; role: string; org: string; quote: string; rating: number; approved: boolean };

const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const avg = (ns: number[]) => (ns.length ? Math.round((ns.reduce((n, v) => n + v, 0) / ns.length) * 10) / 10 : null);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const ACTIONS = new Set([
  "blackout", "blackout-save", "noshow-report", "impact", "impact-send", "trainer", "trainer-save", "cert-revoke",
  "mail-texts", "mail-texts-save", "admin-search",
]);
const PUBLIC = new Set(["trainer"]);

export function createStudioActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const { redis } = ctx;
  const sessions = async () => parse<Session[]>((await redis([["GET", `${K}psess`]]))[0]) ?? [];

  /** People, ratings and certificates for each held workshop. */
  async function held(rs: WorkshopRequest[]) {
    if (!rs.length) return [];
    const rows = await redis(rs.flatMap((r) => [["SCARD", `${K}wattend:${r.id}`], ["LLEN", `${K}wwalk:${r.id}`], ["LRANGE", `${K}wfb:${r.id}`, 0, -1], ["SCARD", `${K}wcert:${r.id}`]]));
    return rs.map((r, i) => ({
      r, people: Number(rows[i * 4]) + Number(rows[i * 4 + 1]),
      ratings: ((rows[i * 4 + 2] as string[]) ?? []).map((f) => (JSON.parse(f) as { rating: number }).rating), certs: Number(rows[i * 4 + 3]),
    }));
  }
  const pastWorkshops = async (t: number) => (await requests(redis)).filter((r) => r.booking && r.booking.when < t && (r.status === "booked" || r.status === "done"));

  async function impact(year: number) {
    const t = now();
    const rs = (await pastWorkshops(t)).filter((r) => new Date(r.booking!.when).getUTCFullYear() === year);
    const [sent] = (await redis([["SMEMBERS", `${K}impsent:${year}`]])) as string[][];
    const by = new Map<string, { email: string; name: string; org: string; workshops: number; people: number; ratings: number[]; certs: number }>();
    for (const x of await held(rs)) {
      const email = x.r.email.toLowerCase();
      const h = by.get(email) ?? { email, name: x.r.name, org: x.r.org, workshops: 0, people: 0, ratings: [], certs: 0 };
      h.workshops++; h.people += x.people; h.ratings.push(...x.ratings); h.certs += x.certs;
      by.set(email, h);
    }
    return [...by.values()].map(({ ratings, ...h }) => ({ ...h, rating: avg(ratings), sent: (sent ?? []).includes(h.email) }))
      .sort((a, z) => z.people - a.people);
  }

  return async function studioActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (!PUBLIC.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (action === "trainer") {
        const t = now();
        const [rawT, ids] = await redis([["GET", `${K}trainer`], ["LRANGE", `${K}testis`, 0, 199]]);
        const ws = await held(await pastWorkshops(t));
        const past = (await sessions()).filter((s) => s.published && s.when < t);
        const sRows = past.length ? ((await redis(past.flatMap((s) => [["SCARD", `${K}pspresent:${s.id}`], ["LRANGE", `${K}psfbl:${s.id}`, 0, -1]])))) : [];
        const sPeople = past.reduce((n, _, i) => n + Number(sRows[i * 2]), 0);
        const sRatings = past.flatMap((_, i) => ((sRows[i * 2 + 1] as string[]) ?? []).map((f) => (JSON.parse(f) as { rating: number }).rating));
        const testis = (ids as string[])?.length ? (await redis((ids as string[]).map((id) => ["GET", `${K}testi:${id}`]))).map((x) => parse<Testimonial>(x)) : [];
        const me = parse<{ name: string; bio: string }>(rawT) ?? { name: "", bio: "" };
        return json({
          name: me.name, bio: me.bio, workshops: ws.length, sessions: past.length, people: ws.reduce((n, x) => n + x.people, 0) + sPeople,
          rating: avg([...ws.flatMap((x) => x.ratings), ...sRatings]),
          testimonials: testis.flatMap((x) => (x?.approved ? [{ id: x.id, name: x.name, role: x.role, org: x.org, quote: x.quote, rating: x.rating }] : [])).slice(0, 12),
        }, 200, "public, max-age=300");
      }
      if (action === "blackout") return json({ days: parse<string[]>((await redis([["GET", `${K}wblack`]]))[0]) ?? [] });
      if (action === "mail-texts") return json({ defaults: MAIL_TEXTS, texts: parse<Partial<Record<MailKey, string>>>((await redis([["GET", `${K}mailtext`]]))[0]) ?? {} });
      if (action === "impact") {
        const year = Number(url.searchParams.get("year")) || new Date(now()).getUTCFullYear();
        return json({ year, hosts: await impact(year) });
      }
      if (action === "noshow-report") {
        const t = now();
        const ss = (await sessions()).filter((s) => s.when < t).sort((a, z) => z.when - a.when).slice(0, 40);
        const rows = ss.length ? ((await redis(ss.flatMap((s) => [["SCARD", `${K}psrsvp:${s.id}`], ["SCARD", `${K}pspresent:${s.id}`]]))) as unknown[]) : [];
        const missed = await noShows(redis, await sessions(), t);
        return json({
          sessions: ss.map((s, i) => {
            const seats = Number(rows[i * 2]), present = Number(rows[i * 2 + 1]);
            return { id: s.id, title: s.title, when: s.when, seats, present, rate: seats && present ? Math.round((present / seats) * 100) : null };
          }),
          repeat: [...missed].filter(([, n]) => n >= 2).map(([email, n]) => ({ email, missed: n })).sort((a, z) => z.missed - a.missed),
        });
      }
      if (action === "admin-search") {
        const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 80);
        // An invoice number can be one digit; anything else needs 2+ characters.
        if (q.length < 2 && !/^\d+$/.test(q)) return json({ requests: [], sessions: [], people: [] });
        const has = (...vs: (string | undefined)[]) => vs.some((v) => v?.toLowerCase().includes(q));
        const num = /^\d+$/.test(q) ? Number(q) : null;
        const reqs = (await requests(redis)).filter((r) => has(r.org, r.name, r.email, r.id, r.booking?.title) || (num !== null && r.invoice?.number === num)).slice(0, 20)
          .map((r) => ({ id: r.id, org: r.org, name: r.name, email: r.email, status: r.status, when: r.booking?.when ?? null, invoice: r.invoice?.number ?? null }));
        const ss = await sessions();
        const lists = ss.length ? ((await redis(ss.map((s) => ["LRANGE", `${K}psrsvpl:${s.id}`, 0, -1]))) as string[][]) : [];
        const people = ss.flatMap((s, i) => (lists[i] ?? []).map((x) => JSON.parse(x) as { name: string; email: string }).filter((p) => has(p.name, p.email))
          .map((p) => ({ session: s.id, title: s.title, when: s.when, name: p.name, email: p.email }))).slice(0, 20);
        return json({ requests: reqs, sessions: ss.filter((s) => has(s.title)).slice(0, 20).map((s) => ({ id: s.id, title: s.title, when: s.when })), people });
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

    if (action === "blackout-save") {
      const days = [...new Set((Array.isArray(b.days) ? b.days : []).map((d) => str(d, 10)).filter((d) => DAY_RE.test(d)))].sort().slice(0, 366);
      await redis([["SET", `${K}wblack`, JSON.stringify(days)]]);
      return json({ days });
    }

    if (action === "trainer-save") {
      const t = { name: str(b.name, 80), bio: str(b.bio, 2000) };
      await redis([["SET", `${K}trainer`, JSON.stringify(t)]]);
      return json(t);
    }

    if (action === "mail-texts-save") {
      const given = (b.texts ?? {}) as Record<string, unknown>;
      const texts = Object.fromEntries((Object.keys(MAIL_TEXTS) as MailKey[]).flatMap((k) => (str(given[k], 600) ? [[k, str(given[k], 600)]] : [])));
      await redis([["SET", `${K}mailtext`, JSON.stringify(texts)]]);
      return json({ texts });
    }

    if (action === "cert-revoke") {
      // Takes the id or the whole certificate address.
      const id = /([a-f0-9]{8,32})\/?$/.exec(str(b.id, 300))?.[1] ?? "";
      const cert = id ? parse<Record<string, unknown>>((await redis([["GET", `${K}cert:${id}`]]))[0]) : null;
      if (!cert) return fail("No such certificate.", 404);
      if (b.undo === true) delete cert.revoked; else cert.revoked = now();
      await redis([["SET", `${K}cert:${id}`, JSON.stringify(cert)]]);
      return json({ id, name: cert.name, course: cert.course, revoked: cert.revoked ?? null });
    }

    // impact-send
    const year = Math.round(Number(b.year));
    const email = str(b.email, 254).toLowerCase();
    const h = (await impact(year)).find((x) => x.email === email);
    if (!h) return fail("No workshops for that host in that year.", 404);
    const [fresh] = await redis([["SADD", `${K}impsent:${year}`, email]]);
    if (!fresh) return fail(`You've already sent ${h.org} their ${year} summary.`, 409);
    const line = (label: string, v: string | number) => `<tr><td style="padding:4px 16px 4px 0;color:#6a6a6a">${label}</td><td style="padding:4px 0;font-weight:bold">${esc(String(v))}</td></tr>`;
    await ctx.send(email, `${h.org}'s ${year} with Light Dunes`, mailWrap(`<p>Hi ${esc(h.name)},</p>
<p>Thank you for hosting us in ${year}. Here's what ${esc(h.org)} did together:</p>
<table>${line("Workshops", h.workshops)}${line("People trained", h.people)}${h.rating !== null ? line("Average rating", `${h.rating} out of 5`) : ""}${line("Certificates", h.certs)}</table>
<p>Ready for the next one? <a href="${esc(`${url.origin}/workshops#request`)}">Ask about a workshop</a>.</p>`));
    return json({ sent: true });
  };
}
