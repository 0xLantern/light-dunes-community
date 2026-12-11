// Resources: a shared library of guides, templates, tools and videos that members
// add for each other (docs/superpowers/specs/2026-12-06-resources-design.md).
// Keys, under community:v1:
//   resources          list of resource ids, newest first
//   resource:<id>      JSON Resource
//   resuseful:<id>     set of member emails who marked it useful
//   resbroken:<id>     set of member emails who reported the link broken
import { K, audit, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** The owner's own member account: may delete any resource and pin. */
  ownerEmail?: string;
};
export const KINDS = ["guide", "template", "tool", "video", "course", "other"] as const;
export type Resource = {
  id: string; title: string; url: string; kind: (typeof KINDS)[number]; note: string;
  by: { email: string; name: string }; at: number; pinned?: boolean;
  /** A named set the owner files it into, e.g. "Starter kit". */
  collection?: string;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function httpUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

const ACTIONS = new Set(["resources", "resource-add", "resource-useful", "resource-delete", "resource-pin", "resource-report", "resource-report-clear", "resource-collection"]);

export function createResourceActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const owner = ctx.ownerEmail?.trim().toLowerCase();
  const isOwnerEmail = (email: string) => !!owner && email.trim().toLowerCase() === owner;
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
  const key = (id: string) => `${K}resource:${id}`;
  const usefulKey = (id: string) => `${K}resuseful:${id}`;
  const brokenKey = (id: string) => `${K}resbroken:${id}`;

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

  const load = async (id: string) => parse<Resource>((await redis([["GET", key(id)]]))[0]);

  return async function resourceActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    const canPin = isOwnerEmail(me.email);

    if (action === "resources") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const [ids] = await redis([["LRANGE", `${K}resources`, 0, -1]]);
      const list = (ids as string[]) ?? [];
      const raws = list.length ? await redis(list.map((id) => ["GET", key(id)])) : [];
      const all = raws.map((r) => parse<Resource>(r)).filter((r): r is Resource => r !== null);
      const sets = (all.length ? await redis(all.map((r) => ["SMEMBERS", usefulKey(r.id)])) : []) as string[][];
      const broken = (all.length ? await redis(all.map((r) => ["SMEMBERS", brokenKey(r.id)])) : []) as string[][];
      const items = all.map(({ by, ...r }, i) => ({
        ...r,
        by: by.name,
        useful: sets[i].length,
        mine: sets[i].includes(me.email),
        canDelete: by.email === me.email || canPin,
        collection: r.collection ?? "",
        // Members only learn they reported it; the count is for the owner.
        broken: canPin ? broken[i].length : 0,
        reportedByMe: broken[i].includes(me.email),
      }));
      // Stable sort: pinned first, newest first within each group (the list order).
      items.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
      return json({ items, canPin });
    }

    const b = await body(req);
    if (b instanceof Response) return b;

    if (action === "resource-add") {
      const title = str(b.title);
      const url = str(b.url);
      const note = str(b.note);
      const kind = KINDS.find((k) => k === b.kind);
      // Refused rather than cut, so nobody's link silently breaks.
      if (!title || title.length > 120) return fail("Give it a title, up to 120 characters.");
      if (!url || url.length > 500 || !httpUrl(url)) return fail("Add a web link (http or https), up to 500 characters.");
      if (!kind) return fail("Pick a type.");
      if (note.length > 500) return fail("Keep the note under 500 characters.");
      if (!(await ctx.limit("community-resource-add", req, 20, 86400))) return fail("You've added a lot today. Try again tomorrow.", 429);
      const r: Resource = { id: random(8), title, url, kind, note, by: { email: me.email, name: me.name }, at: now() };
      await redis([["SET", key(r.id), JSON.stringify(r)], ["LPUSH", `${K}resources`, r.id]]);
      return json({ id: r.id });
    }

    const id = str(b.id).slice(0, 40);
    const r = await load(id);
    if (!r) return fail("That resource is gone.", 404);

    if (action === "resource-useful") {
      const [had] = await redis([["SISMEMBER", usefulKey(id), me.email]]);
      await redis([[had ? "SREM" : "SADD", usefulKey(id), me.email]]);
      return json({ mine: !had });
    }

    if (action === "resource-delete") {
      if (r.by.email !== me.email && !canPin) return fail("Only the person who added it can delete it.", 403);
      await redis([["LREM", `${K}resources`, 0, id], ["DEL", key(id)], ["DEL", usefulKey(id)], ["DEL", brokenKey(id)]]);
      // Only the owner removing someone else's link is a moderation act worth logging.
      if (r.by.email !== me.email) await audit(redis, `Deleted the resource "${r.title}"`, now());
      return json({ ok: true });
    }

    if (action === "resource-report") {
      await redis([["SADD", brokenKey(id), me.email]]);
      return json({ ok: true });
    }

    if (!canPin) return fail("Not allowed.", 403);

    if (action === "resource-report-clear") {
      await redis([["DEL", brokenKey(id)]]);
      await audit(redis, `Cleared broken-link reports on "${r.title}"`, now());
      return json({ ok: true });
    }

    if (action === "resource-collection") {
      const collection = str(b.name);
      if (collection.length > 40) return fail("Keep the collection name under 40 characters.");
      await redis([["SET", key(id), JSON.stringify({ ...r, collection })]]);
      await audit(redis, collection ? `Put "${r.title}" in the collection "${collection}"` : `Took "${r.title}" out of its collection`, now());
      return json({ collection });
    }

    // resource-pin
    const pinned = !r.pinned;
    await redis([["SET", key(id), JSON.stringify({ ...r, pinned })]]);
    await audit(redis, `${pinned ? "Pinned" : "Unpinned"} the resource "${r.title}"`, now());
    return json({ pinned });
  };
}
