// Reach and running it: the follow-up email after a course, unsubscribe, audience page intros, the
// partner badge, CSV exports, and workshop-tick (the daily run for timed emails).
// Spec: docs/superpowers/specs/2026-12-06-workshops-2-design.md
// Keys, under community:v1:
//   followq        list of JSON FollowUp, pushed by api/_courses.ts when someone finishes a course
//   followed       set of emails that have had a follow-up (once per person, ever)
//   nomail         set of emails that unsubscribed from follow-ups
//   unsub:<token>  email for an unsubscribe link (kept a year)
//   audiences      JSON { churches, nonprofits, teams } intros for /for/<audience>
import { K, type Deps, type Member } from "./_community.js";
import { mailWrap, sendReminders } from "./_bookings.js";
import { hostingTick } from "./_hosting.js";
import { slowReplyTick } from "./_crew.js";
import { dripTick, reportTick } from "./_learning.js";
import { sessionTick } from "./_sessions.js";
import { teamTick } from "./_teams.js";
import type { WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & { isOwner: (req: Request) => Promise<boolean>; ownerEmail?: string };
type FollowUp = { email: string; name: string; slug: string; title: string; due: number };

const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const AUDIENCE_KEYS = ["churches", "nonprofits", "teams"] as const;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sends the follow-ups that are due, once per person ever, skipping anyone who unsubscribed. */
export async function sendFollowUps(ctx: Deps, origin: string): Promise<number> {
  const now = (ctx.now ?? Date.now)();
  const random = ctx.random ?? randomHex;
  const [raws] = (await ctx.redis([["LRANGE", `${K}followq`, 0, -1]])) as string[][];
  let sent = 0;
  for (const raw of raws ?? []) {
    const f = parse<FollowUp>(raw);
    if (f && f.due > now) continue;
    await ctx.redis([["LREM", `${K}followq`, 1, raw]]);
    if (!f) continue;
    const [off, fresh] = await ctx.redis([["SISMEMBER", `${K}nomail`, f.email], ["SADD", `${K}followed`, f.email]]);
    if (off || !fresh) continue;
    const token = random(16);
    await ctx.redis([["SET", `${K}unsub:${token}`, f.email, "EX", 365 * 86_400]]);
    await ctx.send(f.email, `Bring "${f.title}" to your team`, mailWrap(`
<p>Hi ${esc(f.name)},</p>
<p>Well done on finishing <strong>${esc(f.title)}</strong>. If it helped you, it could help the people you work with too.</p>
<p>We run free and low-cost workshops in person and online, built around the same course, for churches, non-profits and teams.</p>
<p><a href="${esc(`${origin}/workshops?course=${f.slug}`)}">Ask about a workshop</a></p>
<p style="font-size:12px;color:#8a7a6a">This is the only email like this we'll send. <a href="${esc(`${origin}/api/community?action=unsubscribe&t=${token}`)}" style="color:#8a7a6a">Unsubscribe</a></p>`));
    sent++;
  }
  return sent;
}

/** A CSV cell: quoted, and safe to open in a spreadsheet (no formulas). */
const cell = (v: unknown) => {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const day = (ms: number | undefined) => (ms ? new Date(ms).toISOString().slice(0, 10) : "");

const BADGE = `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="64" viewBox="0 0 260 64" role="img" aria-label="Free courses from Light Dunes">
<rect width="260" height="64" rx="12" fill="#FBF6EE" stroke="#E4D3BC"/>
<circle cx="32" cy="32" r="16" fill="#C2410C"/><path d="M22 38c4-6 8-9 10-9s6 3 10 9" fill="none" stroke="#FBF6EE" stroke-width="2.5" stroke-linecap="round"/>
<text x="58" y="28" font-family="Georgia,serif" font-size="16" font-weight="700" fill="#3B2A1D">Free courses</text>
<text x="58" y="46" font-family="Arial,sans-serif" font-size="12" fill="#9A5222">from Light Dunes</text>
</svg>`;

const ACTIONS = new Set(["workshop-tick", "unsubscribe", "audiences", "audiences-save", "badge", "export"]);

export function createOutreachActions(ctx: Ctx) {
  const { redis } = ctx;

  async function all<T>(listKey: string, prefix: string): Promise<T[]> {
    const [ids] = (await redis([["LRANGE", `${K}${listKey}`, 0, -1]])) as string[][];
    if (!ids?.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}${prefix}${id}`]))).flatMap((r) => (typeof r === "string" ? [JSON.parse(r) as T] : []));
  }
  async function names(emails: string[]): Promise<Map<string, string>> {
    const ms = emails.length ? (await redis(emails.map((e) => ["GET", `${K}m:${e}`]))).map((r) => parse<Member>(r)) : [];
    return new Map(ms.flatMap((m) => (m ? [[m.email, m.name] as [string, string]] : [])));
  }

  async function exportRows(what: string): Promise<unknown[][] | null> {
    if (what === "requests") {
      const rs = await all<WorkshopRequest>("wreqs", "wreq:");
      return [["Received", "Organisation", "Type", "Contact", "Email", "Phone", "City", "Group size", "Format", "Course", "Status", "Workshop date", "Place"],
        ...rs.map((r) => [day(r.at), r.org, r.orgType, r.name, r.email, r.phone, r.city, r.size, r.format, r.course, r.status, day(r.booking?.when), r.booking?.place])];
    }
    if (what === "attendees") {
      const rs = (await all<WorkshopRequest>("wreqs", "wreq:")).filter((r) => r.booking);
      const sets = rs.length ? ((await redis(rs.map((r) => ["SMEMBERS", `${K}wattend:${r.id}`]))) as string[][]) : [];
      const who = await names([...new Set(sets.flat())]);
      return [["Workshop", "Date", "Organisation", "Name", "Email"],
        ...rs.flatMap((r, i) => (sets[i] ?? []).map((e) => [r.booking!.title, day(r.booking!.when), r.org, who.get(e) ?? "", e]))];
    }
    if (what === "completions") {
      const [slugs] = (await redis([["LRANGE", `${K}courses`, 0, -1]])) as string[][];
      const sets = slugs?.length ? ((await redis(slugs.map((s) => ["SMEMBERS", `${K}cdone:${s}`]))) as string[][]) : [];
      const pairs = (slugs ?? []).flatMap((s, i) => (sets[i] ?? []).map((e) => [s, e]));
      const progs = pairs.length ? (await redis(pairs.map(([s, e]) => ["GET", `${K}cprog:${s}:${e}`]))).map((r) => parse<{ cert?: string }>(r)) : [];
      const certs = progs.length ? (await redis(progs.map((p) => ["GET", `${K}cert:${p?.cert ?? "none"}`]))).map((r) => parse<{ name: string; course: string; at: number }>(r)) : [];
      return [["Course", "Name", "Email", "Finished"], ...pairs.map(([s, e], i) => [certs[i]?.course ?? s, certs[i]?.name ?? "", e, day(certs[i]?.at)])];
    }
    return null;
  }

  return async function outreachActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const url = new URL(req.url);

    if (action === "workshop-tick") {
      // Safe to run from anywhere: it only sends emails that are due, each once.
      if (!(await ctx.limit("workshop-tick", req, 30, 3600))) return fail("Try again later.", 429);
      const followups = await sendFollowUps(ctx, url.origin);
      const reminders = await sendReminders(ctx, url.origin);
      const nudges = await dripTick(ctx, url.origin);
      return json({
        followups, reminders, lessonNudges: nudges, ...(await hostingTick(ctx, url.origin)),
        sessionReminders: await sessionTick(ctx, url.origin), teamNudges: await teamTick(ctx, url.origin), report: await reportTick(ctx, url.origin, ctx.ownerEmail ?? ""),
        slowReplies: await slowReplyTick(ctx, ctx.ownerEmail ?? ""),
      });
    }

    if (action === "unsubscribe") {
      const t = url.searchParams.get("t") ?? "";
      const [email] = /^[a-f0-9]{16,64}$/.test(t) ? await redis([["GET", `${K}unsub:${t}`]]) : [null];
      const page = (msg: string, status: number) => new Response(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Light Dunes</title><body style="font-family:Arial,sans-serif;background:#FBF6EE;color:#3B2A1D;display:grid;place-items:center;min-height:90vh"><p style="max-width:420px;text-align:center">${msg}</p></body>`,
        { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      if (typeof email !== "string") return page("This link doesn't work any more. You won't get more emails like that one.", 404);
      await redis([["SADD", `${K}nomail`, email]]);
      return page("You're unsubscribed. We won't send you emails like that again.", 200);
    }

    if (action === "badge") {
      return new Response(BADGE, { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=86400", "cross-origin-resource-policy": "cross-origin" } });
    }

    if (action === "audiences" && req.method === "GET") {
      return json({ ...Object.fromEntries(AUDIENCE_KEYS.map((k) => [k, ""])), ...(parse<Record<string, string>>((await redis([["GET", `${K}audiences`]]))[0]) ?? {}) }, 200, "public, max-age=60");
    }

    if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (action === "export") {
      const what = url.searchParams.get("what") ?? "";
      const rows = await exportRows(what);
      if (!rows) return fail("Choose requests, attendees or completions.");
      return new Response(csv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="light-dunes-${what}.csv"`, "cache-control": "no-store" } });
    }

    // audiences-save
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(await req.text()) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
    const intros = Object.fromEntries(AUDIENCE_KEYS.map((k) => [k, str(b[k], 600)]));
    await redis([["SET", `${K}audiences`, JSON.stringify(intros)]]);
    return json(intros);
  };
}
