// The signed-in workspace on community.xerxesduane.com/workspace: profiles,
// avatars, announcements and notifications. Shares members, sessions and the
// owner check with api/_community.ts, and its keys:
//   members        set of member emails
//   avatar:<code>  JSON {type, b64}, the member's avatar (≤100 KB)
//   ann            list of announcement ids, newest first
//   ann:<id>       announcement JSON
//   n:<email>      list of notification JSON, newest first, last 100
//   nread:<email>  when the member last opened their notifications (ms)
import { K, type Deps, type Member } from "./_community.js";
import { isPro } from "../src/community/plans.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
type Announcement = { id: string; title: string; body: string; at: number; updatedAt: number };
type Notification = { id: string; kind: string; text: string; href: string; at: number };

const AVATAR_MAX = 100_000;
const AVATAR_TYPES = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
const fail = (message: string, status = 400) => json({ error: message }, status);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** What anyone may see about a member. Never the email. */
function publicProfile(m: Member) {
  return { name: m.name, code: m.code, headline: m.headline ?? "", bio: m.bio ?? "", website: m.website ?? "", tags: m.tags ?? [], avatar: m.avatar ?? 0, joined: m.joined, pro: isPro(m, Date.now()), mentor: !!m.mentor };
}

const GET_ACTIONS = new Set(["profile", "avatar", "announcements", "notifications", "members"]);
const POST_ACTIONS = new Set(["profile", "avatar", "announce", "announce-edit", "announce-delete", "notifications-read"]);

export function createWorkspaceActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;

  async function save(m: Member) {
    await redis([["SET", `${K}m:${m.email}`, JSON.stringify(m)]]);
  }

  async function byCode(code: string): Promise<Member | null> {
    if (!/^[a-f0-9]{8}$/.test(code)) return null;
    const [email] = await redis([["GET", `${K}code:${code}`]]);
    if (typeof email !== "string") return null;
    const [raw] = await redis([["GET", `${K}m:${email}`]]);
    return typeof raw === "string" ? (JSON.parse(raw) as Member) : null;
  }

  /** Members who set up a profile (a headline or a skill), by name. Filling a profile is the opt-in. */
  // shortcut: reads every member on each call; page or cache it past a few thousand members.
  async function directory() {
    const [emails] = await redis([["SMEMBERS", `${K}members`]]);
    const list = Array.isArray(emails) ? (emails as string[]) : [];
    const raws = list.length ? await redis(list.map((e) => ["GET", `${K}m:${e}`])) : [];
    return raws
      .filter((r): r is string => typeof r === "string")
      .map((r) => JSON.parse(r) as Member)
      .filter((m) => m.headline || m.tags?.length)
      .map(publicProfile)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async function announcements(): Promise<Announcement[]> {
    const [ids] = await redis([["LRANGE", `${K}ann`, 0, 49]]);
    const list = Array.isArray(ids) ? (ids as string[]) : [];
    if (!list.length) return [];
    const raws = await redis(list.map((id) => ["GET", `${K}ann:${id}`]));
    return raws.filter((r): r is string => typeof r === "string").map((r) => JSON.parse(r) as Announcement);
  }

  async function updateProfile(me: Member, body: Record<string, unknown>): Promise<Response> {
    const website = text(body.website, 200);
    if (website && !/^https:\/\/[^\s]+\.[^\s]+$/.test(website)) return fail("Your website must start with https://");
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => text(t, 24)).filter(Boolean).slice(0, 5) : me.tags ?? [];
    const name = text(body.name, 60) || me.name;
    // Absent flags keep their value, so an older client never switches them off.
    const flag = (v: unknown, was?: boolean) => (typeof v === "boolean" ? v : !!was);
    Object.assign(me, { name, headline: text(body.headline, 80), bio: text(body.bio, 500), website, tags, mentor: flag(body.mentor, me.mentor), buddy: flag(body.buddy, me.buddy) });
    await save(me);
    return json({ profile: { ...publicProfile(me), email: me.email, buddy: !!me.buddy } });
  }

  async function uploadAvatar(me: Member, body: Record<string, unknown>): Promise<Response> {
    const m = AVATAR_TYPES.exec(typeof body.dataUrl === "string" ? body.dataUrl : "");
    if (!m) return fail("Choose a PNG, JPEG or WebP image.");
    // base64 is 4 characters per 3 bytes.
    if (Math.floor((m[2].length * 3) / 4) > AVATAR_MAX) return fail("That image is too large. Try a smaller one.", 413);
    me.avatar = (me.avatar ?? 0) + 1;
    await redis([
      ["SET", `${K}avatar:${me.code}`, JSON.stringify({ type: m[1], b64: m[2] })],
      ["SET", `${K}m:${me.email}`, JSON.stringify(me)],
    ]);
    return json({ avatar: me.avatar });
  }

  async function serveAvatar(code: string): Promise<Response> {
    if (!/^[a-f0-9]{8}$/.test(code)) return fail("No such avatar.", 404);
    const [raw] = await redis([["GET", `${K}avatar:${code}`]]);
    if (typeof raw !== "string") return fail("No such avatar.", 404);
    const { type, b64 } = JSON.parse(raw) as { type: string; b64: string };
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    // The URL carries the version (?v=), so a cached copy is never stale.
    return new Response(bytes, { headers: { "content-type": type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } });
  }

  async function notifications(me: Member): Promise<Response> {
    const [raw, read] = await redis([
      ["LRANGE", `${K}n:${me.email}`, 0, 49],
      ["GET", `${K}nread:${me.email}`],
    ]);
    const since = Number(read ?? 0);
    const own = (Array.isArray(raw) ? (raw as string[]) : []).map((r) => JSON.parse(r) as Notification);
    // Announcements count as notifications for everyone, without writing one per member.
    const ann: Notification[] = (await announcements()).map((a) => ({ id: `ann-${a.id}`, kind: "announcement", text: a.title, href: "/workspace", at: a.at }));
    const items = [...own, ...ann].sort((a, b) => b.at - a.at).slice(0, 50);
    return json({ items, unread: items.filter((i) => i.at > since).length });
  }

  async function announce(body: Record<string, unknown>, id?: string): Promise<Response> {
    const title = text(body.title, 120);
    const bodyText = text(body.body, 5000);
    if (!title) return fail("Give the announcement a title.");
    if (id) {
      const [raw] = await redis([["GET", `${K}ann:${id}`]]);
      if (typeof raw !== "string") return fail("No such announcement.", 404);
      const a = { ...(JSON.parse(raw) as Announcement), title, body: bodyText, updatedAt: now() };
      await redis([["SET", `${K}ann:${id}`, JSON.stringify(a)]]);
      return json(a);
    }
    const at = now();
    const a: Announcement = { id: random(8), title, body: bodyText, at, updatedAt: at };
    await redis([
      ["SET", `${K}ann:${a.id}`, JSON.stringify(a)],
      ["LPUSH", `${K}ann`, a.id],
    ]);
    return json(a);
  }

  return async function workspace(req: Request, action: string): Promise<Response | null> {
    const url = new URL(req.url);
    const isGet = req.method === "GET";
    if (!(isGet ? GET_ACTIONS : POST_ACTIONS).has(action)) return null;

    // Public reads: a profile or avatar by code.
    if (isGet && action === "avatar") return serveAvatar(url.searchParams.get("code") ?? "");
    if (isGet && action === "profile" && url.searchParams.has("code")) {
      const m = await byCode(url.searchParams.get("code") ?? "");
      return m ? json({ profile: publicProfile(m) }) : fail("No such member.", 404);
    }

    let body: Record<string, unknown> = {};
    if (!isGet) {
      if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
      const raw = await req.text();
      if (raw.length > (action === "avatar" ? 150_000 : 10_000)) return fail("That's too large.", 413);
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return fail("Send JSON.");
      }
    }

    // Owner actions.
    if (!isGet && action.startsWith("announce")) {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "announce") return announce(body);
      const id = text(body.id, 32);
      if (action === "announce-edit") return announce(body, id);
      await redis([["LREM", `${K}ann`, 0, id], ["DEL", `${K}ann:${id}`]]);
      return json({ ok: true });
    }

    // The owner's admin page lists announcements with the password, not a member session.
    if (action === "announcements" && (await ctx.isOwner(req))) return json({ items: await announcements() });

    // Member actions.
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    if (action === "profile") return isGet ? json({ profile: { ...publicProfile(me), email: me.email, buddy: !!me.buddy } }) : updateProfile(me, body);
    if (action === "members") return json({ items: await directory() });
    if (action === "avatar") return uploadAvatar(me, body);
    if (action === "announcements") return json({ items: await announcements() });
    if (action === "notifications") return notifications(me);
    await redis([["SET", `${K}nread:${me.email}`, String(now())]]);
    return json({ ok: true });
  };
}
