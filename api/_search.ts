// Search across the workspace: members with a profile, resources, upcoming events, projects,
// open needs and recent feed posts. Read-only over the other modules' keys. Prayer requests
// and messages are private and never searched.
import { K, type Deps, type Member } from "./_community.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null> };
type Hit = { title: string; snippet: string; href: string };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
const PER = 5;

export function createSearchActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const { redis } = ctx;

  async function load<T>(ids: string[] | undefined, prefix: string): Promise<T[]> {
    if (!ids?.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}${prefix}${id}`]))).map((r) => parse<T>(r)).filter((x): x is T => x !== null);
  }

  return async function searchActions(req: Request, action: string): Promise<Response | null> {
    if (action !== "search") return null;
    if (req.method !== "GET") return fail("Method not allowed.", 405);
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
    if (q.length < 2 || q.length > 80) return fail("Search for 2 to 80 characters.");
    const has = (...parts: (string | undefined)[]) => parts.join(" ").toLowerCase().includes(q);
    const cut = (s: string | undefined) => { const t = (s ?? "").replace(/\s+/g, " "); return t.length > 120 ? `${t.slice(0, 117)}…` : t; };

    // shortcut: scans every record in one request; move to Upstash Search if any list passes a few thousand.
    const [members, resources, events, projects, needs, feed] = (await redis([
      ["SMEMBERS", `${K}members`], ["LRANGE", `${K}resources`, 0, 199], ["SMEMBERS", `${K}events`],
      ["LRANGE", `${K}projects`, 0, -1], ["LRANGE", `${K}needs`, 0, -1], ["LRANGE", `${K}feed`, 0, 199],
    ])) as string[][];
    const [ms, rs, es, ps, ns, fs] = await Promise.all([
      load<Member>(members, "m:"), load<{ title: string; note: string }>(resources, "resource:"),
      load<{ id: string; title: string; place: string; detail: string; at: number }>(events, "event:"),
      load<{ id: string; name: string; pitch: string; detail: string }>(projects, "project:"),
      load<{ title: string; for: string; detail: string; closed?: boolean }>(needs, "need:"),
      load<{ id: string; text: string }>(feed, "p:"),
    ]);
    const groups: { kind: string; label: string; items: Hit[] }[] = [
      { kind: "member", label: "Members", items: ms.filter((m) => (m.headline || m.tags?.length) && has(m.name, m.headline, m.bio, ...(m.tags ?? [])))
        .map((m) => ({ title: m.name, snippet: cut(m.headline), href: `/workspace/members/${m.code}` })) },
      { kind: "resource", label: "Resources", items: rs.filter((r) => has(r.title, r.note)).map((r) => ({ title: r.title, snippet: cut(r.note), href: "/workspace/resources" })) },
      { kind: "event", label: "Events", items: es.filter((e) => e.at > now() - 6 * 3600_000 && has(e.title, e.place, e.detail)).sort((a, b) => a.at - b.at)
        .map((e) => ({ title: e.title, snippet: cut(e.place), href: "/workspace/events" })) },
      { kind: "project", label: "Projects", items: ps.filter((p) => has(p.name, p.pitch, p.detail)).map((p) => ({ title: p.name, snippet: cut(p.pitch), href: `/workspace/projects/${p.id}` })) },
      { kind: "need", label: "Needs", items: ns.filter((n) => !n.closed && has(n.title, n.for, n.detail)).map((n) => ({ title: n.title, snippet: cut(n.for), href: "/workspace/needs" })) },
      { kind: "post", label: "Posts", items: fs.filter((p) => has(p.text)).map((p) => ({ title: cut(p.text), snippet: "", href: `/workspace/feed/${p.id}` })) },
    ];
    return json({ groups: groups.map((g) => ({ ...g, items: g.items.slice(0, PER) })).filter((g) => g.items.length) });
  };
}
