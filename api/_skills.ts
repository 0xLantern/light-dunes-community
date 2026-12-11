// Skills: members offer what they're good at, the owner verifies each provider,
// and others send requests by email. A native take on the Skills hackathon
// project (docs/superpowers/specs/2026-12-06-skills-design.md).
// Keys, under community:v1:
//   skills           set of member emails with a listing
//   skill:<email>    JSON Listing
//   asked:<email>    set of member emails who sent this provider a request
//   thanks:<email>   list of JSON thank-you notes, newest first, one per member, the newest 20
// Listings are addressed by the member's public code (code:<code> -> email), never by email.
import { K, audit, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** Where "a listing is waiting" notices go. */
  ownerEmail?: string;
};
export type Listing = {
  email: string; name: string; code: string; title: string; detail: string; skills: string[];
  availability: string; rate: string; verified: boolean; at: number;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The shape members see: no email. */
const pub = ({ email: _email, ...l }: Listing) => l;

function defaultHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const MEMBER = new Set(["skills", "skill-save", "skill-remove", "skill-request", "skill-thanks", "skill-thanks-delete"]);
type Thanks = { id: string; by: { email: string; name: string }; text: string; at: number };
const OWNER = new Set(["skills-admin", "skill-verify"]);

export function createSkillActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const randomHex = ctx.random ?? defaultHex;
  const { redis } = ctx;
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
  const key = (email: string) => `${K}skill:${email}`;
  const askedKey = (email: string) => `${K}asked:${email}`;
  const thanksKey = (email: string) => `${K}thanks:${email}`;
  const moderator = ctx.ownerEmail?.trim().toLowerCase();
  /** A listing as members see it, with its thank-you notes by name only. */
  async function shown(list: Listing[]) {
    const raws = (list.length ? await redis(list.map((l) => ["LRANGE", thanksKey(l.email), 0, -1])) : []) as string[][];
    return list.map((l, i) => ({ ...pub(l), thanks: raws[i].map((r) => JSON.parse(r) as Thanks).map((x) => ({ id: x.id, by: x.by.name, text: x.text, at: x.at })) }));
  }

  async function body(req: Request): Promise<Record<string, unknown> | Response> {
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    try {
      const raw = await req.text();
      if (raw.length > 5_000) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  async function all(): Promise<Listing[]> {
    const [emails] = await redis([["SMEMBERS", `${K}skills`]]);
    const list = (emails as string[]) ?? [];
    const raws = list.length ? await redis(list.map((e) => ["GET", key(e)])) : [];
    return raws.map((r) => parse<Listing>(r)).filter((l): l is Listing => l !== null).sort((a, b) => a.name.localeCompare(b.name));
  }

  async function byCode(code: unknown): Promise<Listing | null> {
    const c = str(code);
    if (!/^[a-f0-9]{8}$/.test(c)) return null;
    const [email] = await redis([["GET", `${K}code:${c}`]]);
    return typeof email === "string" ? parse<Listing>((await redis([["GET", key(email)]]))[0]) : null;
  }

  return async function skillActions(req: Request, action: string): Promise<Response | null> {
    if (!MEMBER.has(action) && !OWNER.has(action)) return null;

    if (OWNER.has(action)) {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "skills-admin") return json({ items: await all() });
      const b = await body(req);
      if (b instanceof Response) return b;
      const l = await byCode(b.code);
      if (!l) return fail("No such listing.", 404);
      await redis([["SET", key(l.email), JSON.stringify({ ...l, verified: b.verified === true })]]);
      if ((b.verified === true) !== l.verified) await audit(redis, `${b.verified === true ? "Verified" : "Un-verified"} the Skills listing of ${l.name}`, now());
      if (b.verified === true && !l.verified) {
        await notify(redis, l.email, { kind: "skills", text: "Your Skills listing is verified and live", href: "/workspace/skills" }, randomHex(8), now());
      }
      return json({ ok: true });
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (action === "skills") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const listings = await all();
      const mine = listings.find((l) => l.email === me.email);
      const items = await shown(listings.filter((l) => l.verified && l.email !== me.email));
      const canModerate = !!moderator && me.email.trim().toLowerCase() === moderator;
      return json({ items, mine: mine ? (await shown([mine]))[0] : null, canModerate });
    }

    const b = await body(req);
    if (b instanceof Response) return b;

    if (action === "skill-save") {
      const title = str(b.title);
      const detail = str(b.detail);
      const availability = str(b.availability);
      const rate = str(b.rate);
      const skills = Array.isArray(b.skills) ? b.skills.map(str).filter(Boolean) : [];
      if (!title || title.length > 120) return fail("Say what you offer, up to 120 characters.");
      if (detail.length > 1000) return fail("Keep the detail under 1000 characters.");
      if (availability.length > 120) return fail("Keep availability under 120 characters.");
      if (rate.length > 60) return fail("Keep the rate under 60 characters.");
      if (skills.length > 8 || skills.some((s) => s.length > 30)) return fail("Up to 8 skills, each up to 30 characters.");
      const [raw] = await redis([["GET", key(me.email)]]);
      const old = parse<Listing>(raw);
      const l: Listing = { email: me.email, name: me.name, code: me.code, title, detail, skills, availability, rate, verified: old?.verified ?? false, at: now() };
      await redis([["SET", key(me.email), JSON.stringify(l)], ["SADD", `${K}skills`, me.email]]);
      // Best effort: the listing shows in /admin either way.
      if (!old && ctx.ownerEmail) {
        await ctx.send(ctx.ownerEmail, `A Skills listing is waiting: ${title}`, `<p>${esc(me.name)} listed "${esc(title)}". Verify it in the community admin page (/admin).</p>`);
      }
      return json({ listing: pub(l) });
    }

    if (action === "skill-remove") {
      await redis([["SREM", `${K}skills`, me.email], ["DEL", key(me.email)], ["DEL", askedKey(me.email)], ["DEL", thanksKey(me.email)]]);
      return json({ ok: true });
    }

    // skill-request and the thank-you notes that follow one
    const l = await byCode(b.code);
    if (!l || !l.verified) return fail("That listing isn't open for requests.", 404);

    if (action === "skill-thanks-delete") {
      if (!moderator || me.email.trim().toLowerCase() !== moderator) return fail("Only the owner removes notes.", 403);
      const raws = ((await redis([["LRANGE", thanksKey(l.email), 0, -1]]))[0] as string[]) ?? [];
      const raw = raws.find((r) => (JSON.parse(r) as Thanks).id === str(b.id));
      if (raw) {
        await redis([["LREM", thanksKey(l.email), 0, raw]]);
        await audit(redis, `Removed a thank-you note on ${l.name}'s listing`, now());
      }
      return json({ ok: true });
    }

    if (l.email === me.email) return fail("That's your own listing.");

    if (action === "skill-thanks") {
      const text = str(b.text);
      if (!text || text.length > 300) return fail("Write a short note, up to 300 characters.");
      const [asked] = await redis([["SISMEMBER", askedKey(l.email), me.email]]);
      if (!asked) return fail("Ask them for help first; then you can thank them here.", 403);
      // One note per member: a new one replaces their old one.
      const raws = ((await redis([["LRANGE", thanksKey(l.email), 0, -1]]))[0] as string[]) ?? [];
      const old = raws.filter((r) => (JSON.parse(r) as Thanks).by.email === me.email).map((r) => ["LREM", thanksKey(l.email), 0, r]);
      const x: Thanks = { id: randomHex(8), by: { email: me.email, name: me.name }, text, at: now() };
      await redis([...old, ["LPUSH", thanksKey(l.email), JSON.stringify(x)], ["LTRIM", thanksKey(l.email), 0, 19]]);
      await notify(redis, l.email, { kind: "skills", text: `${me.name} left you a thank-you note`, href: "/workspace/skills" }, randomHex(8), now());
      return json({ ok: true });
    }

    const message = str(b.message);
    if (!message || message.length > 1000) return fail("Write your request, up to 1000 characters.");
    if (!(await ctx.limit("community-skill-request", req, 10, 86400))) return fail("You've sent a lot of requests today. Try again tomorrow.", 429);
    const ok = await ctx.send(
      l.email,
      `Light Dunes: ${me.name} asked about "${l.title}"`,
      `<p>${esc(me.name)} (${esc(me.email)}) sent you a request about "${esc(l.title)}":</p><blockquote>${esc(message).replace(/\n/g, "<br>")}</blockquote><p>Reply to them directly at ${esc(me.email)}.</p>`,
    );
    if (!ok) return fail("We couldn't send that just now. Try again later.", 502);
    await redis([["SADD", askedKey(l.email), me.email]]);
    return json({ ok: true });
  };
}
