// Batch 8 around the day: a co-trainer's private page, homework after the workshop, saved live-quiz templates per
// course, a host's data download and delete request (and the owner's erase), and the slow-reply nudge to the owner.
// Spec: docs/superpowers/specs/2026-12-07-workshops-8-design.md
// Keys, under community:v1:
//   wcot:<token>          request id for a co-trainer's page (/workshops/crew?t=)
//   whw:<id>:<email>      JSON Homework, one person's answer;  whwby:<id>  set of emails who answered
//   wqtpl:<slug>          JSON { questions } the live-quiz template for a course
// Reads wreq:* / wtok:* (api/_workshops.ts), wattend / wacc / wwalk / wsurv (api/_bookings.ts, api/_care.ts).
import { K, type Deps, type Member } from "./_community.js";
import { mailWrap, rtl } from "./_bookings.js";
import { cleanQuestions } from "./_care.js";
import { SLUG } from "./_courses.js";
import { requests, saveRequest } from "./_hosting.js";
import type { WorkshopRequest } from "./_workshops.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null>; isOwner: (req: Request) => Promise<boolean>; ownerEmail?: string };
type Homework = { email: string; name: string; answer: string; at: number; reviewed?: number; note?: string };

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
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

/** One email to the owner listing requests still "new" after 48 hours, each request once. Run by workshop-tick. */
export async function slowReplyTick(ctx: Deps, ownerEmail: string): Promise<number> {
  const now = (ctx.now ?? Date.now)();
  const late = (await requests(ctx.redis)).filter((r) => r.status === "new" && !r.slowNudge && r.at + 2 * DAY <= now);
  if (!late.length || !ownerEmail) return 0;
  for (const r of late) { r.slowNudge = now; await saveRequest(ctx.redis, r); }
  await ctx.send(ownerEmail, `${late.length} workshop request${late.length === 1 ? "" : "s"} waiting over 2 days`, mailWrap(`
<p>These requests haven't had a reply yet:</p>
<ul>${late.map((r) => `<li>${esc(r.org)} (${esc(r.name)}), asked ${Math.floor((now - r.at) / DAY)} days ago</li>`).join("")}</ul>
<p>Open /admin to answer them.</p>`));
  return late.length;
}

const ACTIONS = new Set([
  "cotrainer-save", "cotrainer-email", "cotrainer-view", "quiz-template", "quiz-template-save", "homework-save", "homework-list", "homework-review",
  "homework-submit", "booking-export", "booking-erase-ask", "request-erase",
]);
const PUBLIC = new Set(["cotrainer-view", "homework-submit", "booking-export", "booking-erase-ask"]);

export function createCrewActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const getReq = async (id: string) => (HEX.test(id) ? parse<WorkshopRequest>((await redis([["GET", `${K}wreq:${id}`]]))[0]) : null);
  async function byKey(prefix: "wtok" | "wcot", t: string) {
    if (!HEX.test(t)) return null;
    const [id] = await redis([["GET", `${K}${prefix}:${t}`]]);
    return typeof id === "string" ? getReq(id) : null;
  }
  const crewUrl = (origin: string, r: WorkshopRequest) => `${origin}/workshops/crew?t=${r.cotrainer!.token}`;

  return async function crewActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    if (!PUBLIC.has(action) && !(await ctx.isOwner(req))) return fail("Not allowed.", 401);
    const url = new URL(req.url);
    const q = (k: string) => url.searchParams.get(k) ?? "";

    if (req.method === "GET") {
      if (action === "cotrainer-view") {
        const r = await byKey("wcot", q("t"));
        if (!r?.booking || !r.cotrainer) return fail("This link doesn't work any more. Ask for a new one.", 404);
        const [accs] = (await redis([["LRANGE", `${K}wacc:${r.id}`, 0, -1]])) as string[][];
        const b = r.booking;
        return json({
          name: r.cotrainer.name, org: r.org, status: r.status, title: b.title, when: b.when, days: b.days ?? [], place: b.place, prep: b.prep,
          hostPrep: r.hostPrep ?? null, materials: r.materials ?? [], trip: r.trip ?? null,
          access: [...(r.access ? [{ name: "The host", text: r.access }] : []), ...(accs ?? []).map((x) => JSON.parse(x) as { name: string; text: string })],
          attendUrl: r.attendKey ? `${url.origin}/workshops/attend/${r.id}?k=${r.attendKey}` : null,
        });
      }
      if (action === "booking-export") {
        const r = await byKey("wtok", q("t"));
        if (!r) return fail("This link doesn't work.", 404);
        // Everything we keep about the host's request, without the owner's private notes or the co-trainer's contact.
        const { ownerNote: _note, cotrainer: _crew, slowNudge: _nudge, ...mine } = r;
        return json(mine, 200, { "content-disposition": `attachment; filename="light-dunes-booking-${r.id}.json"` });
      }
      if (action === "quiz-template") {
        const slug = q("course");
        if (!SLUG.test(slug)) return fail("No such course.", 404);
        return json(parse<{ questions: unknown[] }>((await redis([["GET", `${K}wqtpl:${slug}`]]))[0]) ?? { questions: [] });
      }
      if (action === "homework-list") {
        const r = await getReq(q("id"));
        if (!r) return fail("No such request.", 404);
        const [emails] = (await redis([["SMEMBERS", `${K}whwby:${r.id}`]])) as string[][];
        const items = emails?.length ? (await redis(emails.map((e) => ["GET", `${K}whw:${r.id}:${e}`]))).flatMap((x) => (typeof x === "string" ? [JSON.parse(x) as Homework] : [])) : [];
        return json({ homework: r.homework ?? null, items: items.sort((a, z) => a.at - z.at) });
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

    if (action === "booking-erase-ask") {
      const r = await byKey("wtok", str(b.t, 64));
      if (!r) return fail("This link doesn't work.", 404);
      if (!(await ctx.limit("community-erase-ask", req, 3, 3600))) return fail("Too many tries. Try again in an hour.", 429);
      if (!r.eraseAsked) {
        r.eraseAsked = now();
        await saveRequest(redis, r);
        if (ctx.ownerEmail) await ctx.send(ctx.ownerEmail, `${r.org} asked us to delete their data`, mailWrap(`<p>${esc(r.name)} at ${esc(r.org)} asked us to delete their data.</p><p>Open /admin, find the request and press Erase. Money records stay for the accounts.</p>`));
      }
      return json({ eraseAsked: r.eraseAsked });
    }

    if (action === "homework-submit") {
      const me = await ctx.member(req);
      if (!me) return fail("Sign in first.", 401);
      const r = await getReq(str(b.id, 32));
      if (!r?.booking || !r.attendKey || str(b.k, 64) !== r.attendKey || !r.homework) return fail("There's no homework for this workshop.", 404);
      if (now() < r.booking.when) return fail("The homework opens when the workshop starts.", 409);
      const [present] = await redis([["SISMEMBER", `${K}wattend:${r.id}`, me.email]]);
      if (!present) return fail("Sign in at the door first.", 403);
      const answer = str(b.answer, 2000);
      if (answer.length < 2) return fail("Write your answer or paste a link.");
      const [first] = await redis([["SADD", `${K}whwby:${r.id}`, me.email]]);
      if (!first) return fail("You've already sent your homework. Thank you!", 409);
      const h: Homework = { email: me.email, name: me.name, answer, at: now() };
      await redis([["SET", `${K}whw:${r.id}:${me.email}`, JSON.stringify(h)]]);
      return json({ ok: true });
    }

    if (action === "quiz-template-save") {
      const slug = str(b.course, 40);
      if (!SLUG.test(slug)) return fail("No such course.", 404);
      const questions = cleanQuestions(b.questions);
      if (!questions.length) return fail("Add at least one question with 2 or more answers and the right one marked.");
      await redis([["SET", `${K}wqtpl:${slug}`, JSON.stringify({ questions })]]);
      return json({ questions });
    }

    const r = await getReq(str(b.id, 32));
    if (!r) return fail("No such request.", 404);

    if (action === "cotrainer-save") {
      const name = str(b.name, 80), email = str(b.email, 254).toLowerCase();
      if (!name) {
        if (r.cotrainer) await redis([["DEL", `${K}wcot:${r.cotrainer.token}`]]);
        delete r.cotrainer;
        await saveRequest(redis, r);
        return json({ cotrainer: null });
      }
      if (name.length < 2 || !EMAIL.test(email)) return fail("Give the co-trainer's name and email.");
      const token = r.cotrainer?.token ?? random(16);
      r.cotrainer = { name, email, token };
      await redis([["SET", `${K}wcot:${token}`, r.id], ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
      return json({ cotrainer: r.cotrainer, url: crewUrl(url.origin, r) });
    }

    if (action === "cotrainer-email") {
      if (!r.cotrainer || !r.booking) return fail("Add the co-trainer and book the workshop first.");
      await ctx.send(r.cotrainer.email, `You're co-training "${r.booking.title}" with ${r.org}`, mailWrap(`
<p>Hi ${esc(r.cotrainer.name)},</p>
<p>Thank you for co-training <strong>${esc(r.booking.title)}</strong> with ${esc(r.org)}.</p>
<p><a href="${esc(crewUrl(url.origin, r))}">Your page for the day</a> has the time and place, the host's notes, access needs, the travel checklist and a calendar file.</p>`));
      return json({ sent: true });
    }

    if (action === "homework-save") {
      const text = str(b.text, 1000);
      if (text) r.homework = { text, at: now() };
      else delete r.homework;
      await saveRequest(redis, r);
      return json({ homework: r.homework ?? null });
    }

    if (action === "homework-review") {
      const email = str(b.email, 254).toLowerCase();
      const h = parse<Homework>((await redis([["GET", `${K}whw:${r.id}:${email}`]]))[0]);
      if (!h) return fail("No homework from that person.", 404);
      h.reviewed = now();
      h.note = str(b.note, 1000);
      await redis([["SET", `${K}whw:${r.id}:${email}`, JSON.stringify(h)]]);
      if (h.note) {
        const title = r.booking?.title ?? "your workshop";
        if (r.lang === "ar") await ctx.send(h.email, `ملاحظات على واجبك من "${title}"`, mailWrap(rtl(`<p>مرحباً ${esc(h.name)}،</p><p>شكراً لإرسال واجبك. هذه ملاحظات المدرّب:</p><p>${esc(h.note).replace(/\n/g, "<br>")}</p>`)));
        else await ctx.send(h.email, `Feedback on your homework from "${title}"`, mailWrap(`<p>Hi ${esc(h.name)},</p><p>Thank you for sending your homework. Here's the trainer's feedback:</p><p>${esc(h.note).replace(/\n/g, "<br>")}</p>`));
      }
      return json({ homework: h });
    }

    // request-erase: personal details go; the organisation and money records stay for the accounts.
    if (r.status === "booked" && r.booking && r.booking.when > now()) return fail("This workshop is still booked. Cancel it first.", 409);
    const cmds: (string | number)[][] = [["DEL", `${K}wwalk:${r.id}`], ["DEL", `${K}wsurv:${r.id}`], ["DEL", `${K}wacc:${r.id}`]];
    if (r.token) cmds.push(["DEL", `${K}wtok:${r.token}`]);
    if (r.cotrainer) cmds.push(["DEL", `${K}wcot:${r.cotrainer.token}`]);
    Object.assign(r, { name: "Removed", email: "", phone: "", note: "", ownerNote: "", erased: now() });
    for (const k of ["token", "access", "hostPrep", "reschedule", "cotrainer", "eraseAsked", "ref"] as const) delete r[k];
    if (r.terms) r.terms = { name: "Removed", at: r.terms.at };
    await redis([...cmds, ["SET", `${K}wreq:${r.id}`, JSON.stringify(r)]]);
    return json({ erased: r.erased });
  };
}
