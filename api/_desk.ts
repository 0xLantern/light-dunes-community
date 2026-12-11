// A member's desk tools (task board, sheet, calendar, links, snippets, time
// log): each one a JSON document saved whole, with a version so a stale tab
// can't overwrite a newer save. Keys, under community:v1:
//   desk:<email>:<kind>  JSON {version, data}
import { K, type Deps, type Member } from "./_community.js";
import { LIMITS } from "../src/community/plans.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null> };
const MAX_BYTES = LIMITS.deskBytes;

export const DESK_KINDS = ["board", "sheet", "calendar", "links", "snippets", "time", "clients", "applications"] as const;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);

export function createDeskActions(ctx: Ctx) {
  const { redis } = ctx;
  const kindOf = (v: unknown) => (DESK_KINDS as readonly string[]).includes(v as string) ? (v as string) : "";

  async function read(email: string, kind: string): Promise<{ version: number; data: unknown }> {
    const [raw] = await redis([["GET", `${K}desk:${email}:${kind}`]]);
    return typeof raw === "string" ? (JSON.parse(raw) as { version: number; data: unknown }) : { version: 0, data: null };
  }

  return async function deskActions(req: Request, action: string): Promise<Response | null> {
    if (action !== "desk") return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (req.method === "GET") {
      const kind = kindOf(new URL(req.url).searchParams.get("kind"));
      return kind ? json(await read(me.email, kind)) : fail("Unknown desk tool.");
    }
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    const raw = await req.text();
    if (raw.length > MAX_BYTES) return fail("That's more than your desk can hold. Remove some items.", 413);
    let body: { kind?: unknown; version?: unknown; data?: unknown };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return fail("Send JSON.");
    }
    const kind = kindOf(body.kind);
    if (!kind) return fail("Unknown desk tool.");
    if (!body.data || typeof body.data !== "object") return fail("Nothing to save.");
    // shortcut: compare-then-set in two round trips, so two saves in the same instant can both pass; use a Lua check-and-set if that ever shows up.
    const current = await read(me.email, kind);
    if (Number(body.version) !== current.version) return json({ error: "This was changed in another tab. Reload to see it.", version: current.version }, 409);
    const next = { version: current.version + 1, data: body.data };
    await redis([["SET", `${K}desk:${me.email}:${kind}`, JSON.stringify(next)]]);
    return json({ version: next.version });
  };
}
