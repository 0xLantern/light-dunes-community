import { createCommunityHandler } from "./_community.js";
import { createWorkspaceActions } from "./_workspace.js";
import { createFeedActions } from "./_feed.js";
import { createChatActions } from "./_chat.js";
import { createDeskActions } from "./_desk.js";
import { createAiActions } from "./_ai.js";
import { createPlanActions } from "./_plans.js";
import { createNeedActions } from "./_needs.js";
import { createProjectActions } from "./_projects.js";
import { createResourceActions } from "./_resources.js";
import { createEventActions } from "./_events.js";
import { createPrayerActions } from "./_prayer.js";
import { createSkillActions } from "./_skills.js";
import { createStudyActions } from "./_study.js";
import { createModerationActions } from "./_moderation.js";
import { createDigestActions } from "./_digest.js";
import { createPeopleActions } from "./_people.js";
import { createSavedActions } from "./_saved.js";
import { createSearchActions } from "./_search.js";
import { createAdminActions } from "./_admin.js";
import { createCoursesActions } from "./_courses.js";
import { createWorkshopActions } from "./_workshops.js";
import { createTeamActions } from "./_teams.js";
import { createBookingActions } from "./_bookings.js";
import { createOutreachActions } from "./_outreach.js";
import { createHostingActions } from "./_hosting.js";
import { createLearningActions } from "./_learning.js";
import { createSessionActions } from "./_sessions.js";
import { createOpsActions } from "./_ops.js";
import { createStudioActions } from "./_studio.js";
import { createDealActions } from "./_deals.js";
import { createCareActions } from "./_care.js";
import { createLedgerActions, withAudit } from "./_ledger.js";
import { createCrewActions } from "./_crew.js";
import type { BibleIndex } from "./_refs.js";
import bibleIndex from "./bible-index.json" with { type: "json" };
import Anthropic from "@anthropic-ai/sdk";
import { OWNER_EMAIL, redis, underLimit } from "./_redis.js";

// Xerxes's own business address, on the domain already verified in Resend.
const FROM = process.env.COMMUNITY_FROM || "Light Dunes <hi@xerxesduane.com>";

async function send(to: string, subject: string, html: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], subject, html }),
    });
    // The status and Resend's reason, never the recipient or the body.
    if (!res.ok) console.error("[community] resend", res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (err) {
    console.error("[community] resend", String(err).slice(0, 200));
    return false;
  }
}

const MODEL = "claude-sonnet-5-5";
let client: Anthropic | undefined;

async function generate(prompt: string, maxTokens: number): Promise<string> {
  // Created on first use: Worker secrets are only in process.env once a request runs.
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  // Short writing jobs: thinking off (Sonnet 5.5 takes "between_tools", not "disabled"), low effort.
  // fallbacks "default" retries some refusal categories on Sonnet 5 inside the same call.
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    thinking: { type: "between_tools" },
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: prompt }],
  });
  if (res.stop_reason === "refusal") throw new Error(`refusal ${res.stop_details?.category ?? ""}`);
  return res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}

// The Bible study helper (api/_study.ts). Verse text comes from public/bible/, never from the model.
const index = bibleIndex as BibleIndex;
// Word for word the prompt tested in Light Dunes tools/study-eval/eval.py (STUDY_SYSTEM).
const STUDY_SYSTEM = [
  "You help Christians study the Bible. Answer the question in under 200 words, in plain language.",
  "Never write out Scripture, and put no Bible references in the answer. List references only in `references`; the app shows the exact text beside your answer. For each reference give one line in `why` saying what the passage shows. Choose references that directly support the answer. Prefer fewer, stronger ones, at most 8, each at most 6 verses long.",
  "Where Christian traditions differ (for example Catholic, Orthodox, Reformed, Wesleyan, Pentecostal), name the main views fairly in `views` and do not pick one. Otherwise leave `views` empty.",
  "Do not write sermons, do not write prayers in another person's voice, and do not speak as any person. If asked to, say what this tool is for.",
  "If the question is about a personal crisis, answer briefly and kindly, and urge the person to speak with their pastor or someone they trust.",
  "If it is not a Bible study question, set `in_scope` to false and say so in one sentence.",
].join("\n");
const STUDY_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string" },
    views: { type: "string" },
    in_scope: { type: "boolean" },
    references: {
      type: "array",
      items: {
        type: "object",
        properties: {
          book: { type: "string", enum: Object.keys(index.BSB.books) },
          chapter: { type: "integer" },
          verse_start: { type: "integer" },
          verse_end: { type: "integer" },
          why: { type: "string" },
        },
        required: ["book", "chapter", "verse_start", "verse_end", "why"],
        additionalProperties: false,
      },
    },
  },
  required: ["answer", "views", "in_scope", "references"],
  additionalProperties: false,
};

async function study(question: string): Promise<unknown> {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: STUDY_SYSTEM,
    output_config: { effort: "medium", format: { type: "json_schema", schema: STUDY_SCHEMA } },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: question }],
  });
  if (res.stop_reason !== "end_turn") throw new Error(`stop ${res.stop_reason} ${res.stop_details?.category ?? ""}`);
  return JSON.parse(res.content.map((b) => (b.type === "text" ? b.text : "")).join(""));
}

const deps = { redis, limit: underLimit, send, ownerSecret: process.env.OWNER_PASSWORD };
const base = createCommunityHandler(deps);
const ctx = { ...deps, member: base.member, isOwner: base.isOwner };
// The admin part first: it holds back a suspended member's posts. Then workspace parts (docs/community-workspace.md); anything they don't own is the lessons community.
const parts = [createAdminActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createWorkspaceActions(ctx), createModerationActions(ctx), createDigestActions(ctx), createPeopleActions(ctx), createSavedActions(ctx), createSearchActions(ctx), createCoursesActions(ctx), createTeamActions(ctx), createWorkshopActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createBookingActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createOutreachActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createHostingActions(ctx), createLearningActions(ctx), createSessionActions(ctx), createOpsActions(ctx), createStudioActions(ctx), createDealActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createCareActions(ctx), createLedgerActions(ctx), createCrewActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createFeedActions(ctx), createChatActions(ctx), createDeskActions(ctx), createAiActions({ ...ctx, generate }), createPlanActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createNeedActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createProjectActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createResourceActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createEventActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createPrayerActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createSkillActions({ ...ctx, ownerEmail: OWNER_EMAIL }), createStudyActions({ ...ctx, index, study })].map((part) => withAudit(ctx, part));
async function handler(req: Request): Promise<Response> {
  const action = new URL(req.url).searchParams.get("action") ?? "";
  for (const part of parts) {
    const res = await part(req, action);
    if (res) return res;
  }
  return base(req);
}

// Node runtime on Vercel: the Edge build rejects @opentelemetry/api, which the Anthropic SDK imports.
export async function community(req: Request): Promise<Response> {
  try {
    return await handler(req);
  } catch (err) {
    console.error("[community]", String(err).slice(0, 300));
    return Response.json({ error: "Something went wrong. Try again." }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}

export default { fetch: community };
