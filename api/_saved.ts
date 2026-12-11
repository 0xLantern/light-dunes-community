// Saved items: a member's own bookmarks of resources, events, posts, needs and projects.
// The title and link are the member's own copy, kept so the Saved page needs no lookups;
// a saved item whose target was deleted just leads to its section.
// Keys, under community:v1:
//   saved:<email>  list of JSON {kind, id, title, href, at}, newest first, at most 200
import { K, type Deps, type Member } from "./_community.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null> };
type Saved = { kind: string; id: string; title: string; href: string; at: number };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const KINDS = new Set(["resource", "event", "post", "need", "project"]);
const MAX = 200;

export function createSavedActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const { redis } = ctx;

  return async function savedActions(req: Request, action: string): Promise<Response | null> {
    if (action !== "saved" && action !== "save-toggle") return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    const key = `${K}saved:${me.email}`;
    const raws = ((await redis([["LRANGE", key, 0, -1]]))[0] as string[]) ?? [];

    if (action === "saved") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      return json({ items: raws.map((r) => JSON.parse(r) as Saved) });
    }

    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 2_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
    const kind = str(b.kind);
    const id = str(b.id).slice(0, 40);
    if (!KINDS.has(kind) || !id) return fail("Save a resource, event, post, need or project.");
    const had = raws.find((r) => { const s = JSON.parse(r) as Saved; return s.kind === kind && s.id === id; });
    if (had) {
      await redis([["LREM", key, 0, had]]);
      return json({ saved: false });
    }
    const title = str(b.title);
    const href = str(b.href);
    // Only links inside the workspace, so a saved item can't point anywhere else.
    if (!title || title.length > 120) return fail("Give it a title, up to 120 characters.");
    if (!/^\/workspace(\/[A-Za-z0-9/_-]*)?$/.test(href)) return fail("That link isn't in the workspace.");
    if (raws.length >= MAX) return fail(`You can save up to ${MAX} items. Remove some first.`);
    const s: Saved = { kind, id, title, href, at: now() };
    await redis([["LPUSH", key, JSON.stringify(s)]]);
    return json({ saved: true });
  };
}
