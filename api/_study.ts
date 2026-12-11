// The Bible study helper (Light Dunes docs/14): one question in, a short answer
// and checked references out. The model never supplies verse text; the page
// reads it from public/bible/. Nothing about the question is stored or logged:
// only the shared per-day AI counter changes.
import type { Deps, Member } from "./_community.js";
import { AI_DAILY_LIMIT, aiQuotaKey } from "./_ai.js";
import { checkRefs, VERSIONS, type BibleIndex, type Version } from "./_refs.js";

export type StudyDraft = { answer: string; views: string; in_scope: boolean; references: unknown };

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  index: BibleIndex;
  /** One call to the model; returns its parsed JSON reply. */
  study: (question: string) => Promise<unknown>;
};

const NO_ANSWER = "The helper didn't answer. Try again in a moment.";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);

function isDraft(d: unknown): d is StudyDraft {
  if (!d || typeof d !== "object") return false;
  const { answer, views, in_scope } = d as Record<string, unknown>;
  return typeof answer === "string" && typeof views === "string" && typeof in_scope === "boolean";
}

export function createStudyActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;

  return async function studyActions(req: Request, action: string): Promise<Response | null> {
    if (action !== "study") return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    let body: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 12_000) return fail("That's too long.", 413);
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (question.length < 5) return fail("Type your question first.");
    if (question.length > 500) return fail("Keep the question under 500 characters.");
    const version: Version = VERSIONS.includes(body.version as Version) ? (body.version as Version) : "BSB";

    // Count first, so parallel requests can't slip past the limit.
    const key = aiQuotaKey(me.email, now());
    const [used] = await ctx.redis([["INCR", key], ["EXPIRE", key, 2 * 86400]]);
    const limit = AI_DAILY_LIMIT;
    if (Number(used) > limit) return fail(`You've used today's ${limit} AI requests. They reset at midnight UTC.`, 429);

    let draft: unknown;
    try {
      draft = await ctx.study(question);
    } catch (err) {
      // Only the kind of error: a JSON parse error's message quotes the model's reply.
      const kind = err instanceof SyntaxError ? "reply was not JSON" : err instanceof Error && /^stop /.test(err.message) ? err.message.slice(0, 80) : err instanceof Error ? err.name : "unknown";
      console.error("[community] study", kind);
      return fail(NO_ANSWER, 502);
    }
    if (!isDraft(draft)) {
      console.error("[community] study", "reply had the wrong shape");
      return fail(NO_ANSWER, 502);
    }

    const t = ctx.index[version];
    return json({
      answer: draft.answer.trim().slice(0, 1500),
      views: draft.views.trim().slice(0, 600),
      in_scope: draft.in_scope,
      version,
      translation: t.name,
      credit: t.credit,
      references: draft.in_scope ? checkRefs(ctx.index, version, draft.references) : [],
      used: Number(used),
      limit,
    });
  };
}
