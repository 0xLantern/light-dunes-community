// The workspace's AI writing tools, on the site's Groq key, with a daily
// quota per member. Keys, under community:v1:
//   aiq:<email>:<YYYY-MM-DD>  requests used that UTC day (kept 2 days)
import { K, type Deps, type Member } from "./_community.js";
import { LIMITS } from "../src/community/plans.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  /** Run one prompt and return the model's text. */
  generate: (prompt: string, maxTokens: number) => Promise<string>;
};

/** Every member's daily allowance. */
export const AI_DAILY_LIMIT = LIMITS.aiDaily;

/** The per-day counter every AI tool shares (writing tools and the study helper). */
export const aiQuotaKey = (email: string, nowMs: number): string => `${K}aiq:${email}:${new Date(nowMs).toISOString().slice(0, 10)}`;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const HONEST = "Use only facts the person gave. Never invent experience, tools, clients, numbers or results; if something the job asks for is missing, leave it out.";

const REWRITE: Record<string, string> = {
  grammar: "Fix grammar, spelling and punctuation. Keep the wording and tone otherwise the same.",
  professional: "Rewrite it to sound professional and clear, suitable for a client.",
  friendly: "Rewrite it to sound warm and friendly while staying professional.",
  shorter: "Make it about half as long, keeping every important point.",
  simpler: "Rewrite it in plain, simple English that anyone can read.",
  english: "Translate it into natural English.",
};

const PLATFORM: Record<string, string> = {
  upwork: "an Upwork proposal: under 180 words, open with the client's problem, no greeting like 'Dear Sir'",
  onlinejobs: "an OnlineJobs.ph application: under 200 words, friendly, mention availability in the client's time zone",
  email: "a short cold email: subject line, then under 150 words",
};

function prompt(tool: string, body: Record<string, unknown>): string | Response {
  if (tool === "rewrite") {
    const how = REWRITE[text(body.mode, 20)];
    const input = text(body.text, 4000);
    if (!how) return fail("Pick how to rewrite it.");
    if (input.length < 5) return fail("Paste some text first.");
    return `${how} Reply with the rewritten text only, no preamble or quotes.\n\nTEXT:\n"""\n${input}\n"""`;
  }
  if (tool === "proposal" || tool === "cover-letter") {
    const job = text(body.job, 5000);
    const experience = text(body.experience, 3000);
    if (job.length < 20) return fail("Paste the job post first.");
    if (experience.length < 5) return fail("Add a few lines about your experience.");
    const shape = tool === "proposal" ? PLATFORM[text(body.platform, 20)] ?? PLATFORM.upwork : "a cover letter: a greeting, two or three short paragraphs, a sign-off, under 250 words";
    return `You help a freelancer or virtual assistant apply for work. Write ${shape}, answering what this job post actually asks for. ${HONEST} After the text, add a line "Gaps:" listing anything the post asks for that the experience doesn't cover, or "Gaps: none".\n\nJOB POST:\n"""\n${job}\n"""\n\nMY EXPERIENCE:\n"""\n${experience}\n"""`;
  }
  return fail("Unknown tool.");
}

export function createAiActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const { redis } = ctx;
  const quotaKey = (email: string) => aiQuotaKey(email, now());

  return async function aiActions(req: Request, action: string): Promise<Response | null> {
    if (action !== "ai" && action !== "ai-quota") return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (action === "ai-quota") {
      const [used] = await redis([["GET", quotaKey(me.email)]]);
      return json({ used: Number(used ?? 0), limit: AI_DAILY_LIMIT });
    }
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

    const built = prompt(text(body.tool, 20), body);
    if (built instanceof Response) return built;

    // Count first, so parallel requests can't slip past the limit.
    const key = quotaKey(me.email);
    const [used] = await redis([["INCR", key], ["EXPIRE", key, 2 * 86400]]);
    const limit = AI_DAILY_LIMIT;
    if (Number(used) > limit) return fail(`You've used today's ${limit} AI requests. They reset at midnight UTC.`, 429);

    let out: string;
    try {
      out = (await ctx.generate(built, 900)).trim();
    } catch (err) {
      console.error("[community] ai", String(err).slice(0, 200));
      return fail("The AI didn't answer. Try again in a moment.", 502);
    }
    return json({ text: out, used: Number(used), limit });
  };
}
