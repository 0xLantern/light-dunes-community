// Reports on prayer requests and resources, and the owner audit log. Feed posts keep their
// own reports in api/_feed.ts (actions "report"/"report-dismiss", key "reports"), so these
// use item-* names and their own key.
// Keys, under community:v1:
//   itemreports  list of JSON reports, newest first, the newest 200
//   audit        list of JSON { at, what }, newest first, the newest 200 (written by audit() in _community.ts)
import { K, audit, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
type Report = { id: string; kind: "prayer" | "resource"; target: string; reason: string; by: { email: string; name: string }; at: number };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ACTIONS = new Set(["item-report", "item-reports", "item-report-dismiss", "audit"]);
const LIST = `${K}itemreports`;
/** Where each kind is stored, what the owner sees of it, and where to go to act on it. */
const KINDS = {
  prayer: { key: "prayer", show: (o: { text?: string }) => o.text ?? "", href: "/workspace/prayer" },
  resource: { key: "resource", show: (o: { title?: string }) => o.title ?? "", href: "/workspace/resources" },
} as const;

export function createModerationActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;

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
  const list = async () => (((await redis([["LRANGE", LIST, 0, -1]]))[0] as string[]) ?? []);

  return async function moderationActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;

    if (action === "item-report") {
      const me = await ctx.member(req);
      if (!me) return fail("Sign in first.", 401);
      const b = await body(req);
      if (b instanceof Response) return b;
      const kind = b.kind === "prayer" || b.kind === "resource" ? b.kind : null;
      const target = str(b.id).slice(0, 40);
      const reason = str(b.reason);
      if (!kind) return fail("Report a prayer request or a resource.");
      if (reason.length > 200) return fail("Keep the reason under 200 characters.");
      const [exists] = await redis([["GET", `${K}${KINDS[kind].key}:${target}`]]);
      if (typeof exists !== "string") return fail("That's gone already.", 404);
      if (!(await ctx.limit("community-report", req, 20, 86400))) return fail("You've sent a lot of reports today. Try again tomorrow.", 429);
      // One open report per member per item.
      const dupe = (await list()).some((r) => { const x = JSON.parse(r) as Report; return x.target === target && x.by.email === me.email; });
      if (dupe) return json({ ok: true });
      const r: Report = { id: random(8), kind, target, reason, by: { email: me.email, name: me.name }, at: now() };
      await redis([["LPUSH", LIST, JSON.stringify(r)], ["LTRIM", LIST, 0, 199]]);
      return json({ ok: true });
    }

    if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);

    if (action === "audit") {
      const [raws] = await redis([["LRANGE", `${K}audit`, 0, 199]]);
      return json({ items: ((raws as string[]) ?? []).map((r) => JSON.parse(r)) });
    }

    if (action === "item-reports") {
      const reports = (await list()).map((r) => JSON.parse(r) as Report);
      const raws = reports.length ? await redis(reports.map((r) => ["GET", `${K}${KINDS[r.kind].key}:${r.target}`])) : [];
      const items = reports.map((r, i) => ({
        id: r.id, kind: r.kind, reason: r.reason, by: r.by.name, at: r.at, href: KINDS[r.kind].href,
        // A report outlives its item when the item was deleted; the owner just dismisses it.
        text: typeof raws[i] === "string" ? KINDS[r.kind].show(JSON.parse(raws[i] as string)) : "(already deleted)",
      }));
      return json({ items });
    }

    // item-report-dismiss
    const b = await body(req);
    if (b instanceof Response) return b;
    const raw = (await list()).find((r) => (JSON.parse(r) as Report).id === str(b.id));
    if (!raw) return fail("That report is gone.", 404);
    const r = JSON.parse(raw) as Report;
    await redis([["LREM", LIST, 0, raw]]);
    await audit(redis, `Dismissed a report on a ${r.kind}`, now());
    return json({ ok: true });
  };
}
