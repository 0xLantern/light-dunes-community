import test from "node:test";
import assert from "node:assert/strict";
import { AI_DAILY_LIMIT, createAiActions } from "../api/_ai.ts";
import { setup, signIn } from "./community-test-kit.mjs";

function make() {
  const prompts = [];
  const generate = async (prompt) => { prompts.push(prompt); return "  Polished text.  "; };
  const t = setup([(ctx) => createAiActions({ ...ctx, generate })]);
  return { t, prompts };
}
const run = (t, cookie, body) => t.call("ai", { method: "POST", cookie, body });

test("a rewrite returns the model's text and counts against today's quota", async () => {
  const { t, prompts } = make();
  const c = await signIn(t);
  const res = await (await run(t, c, { tool: "rewrite", mode: "professional", text: "hey can u send the file asap" })).json();
  assert.equal(res.text, "Polished text.");
  assert.equal(res.used, 1);
  assert.equal(res.limit, AI_DAILY_LIMIT);
  assert.match(prompts[0], /professional/i);
  assert.match(prompts[0], /hey can u send the file asap/);
  assert.deepEqual(await t.json("ai-quota", { cookie: c }), { used: 1, limit: AI_DAILY_LIMIT });
});

test("proposals and cover letters need the job post, and are told not to invent experience", async () => {
  const { t, prompts } = make();
  const c = await signIn(t);
  assert.equal((await run(t, c, { tool: "proposal", job: "", experience: "3 years GHL" })).status, 400);
  await run(t, c, { tool: "proposal", job: "Need a GHL VA for a real estate team, 20 hrs/week", experience: "3 years GHL", platform: "upwork" });
  await run(t, c, { tool: "cover-letter", job: "Executive assistant to a CEO in Sydney", experience: "5 years EA" });
  for (const p of prompts) assert.match(p, /only|not invent|never invent/i);
  assert.match(prompts[0], /Upwork/);
});

test("signed out, unknown tools and a spent quota are refused", async () => {
  const { t } = make();
  assert.equal((await run(t, undefined, { tool: "rewrite", mode: "shorter", text: "some text here" })).status, 401);
  const c = await signIn(t);
  assert.equal((await run(t, c, { tool: "essay", text: "write me something" })).status, 400);
  assert.equal((await run(t, c, { tool: "rewrite", mode: "pirate", text: "some text here" })).status, 400);
  for (let i = 0; i < AI_DAILY_LIMIT; i++) await run(t, c, { tool: "rewrite", mode: "shorter", text: "some text here" });
  const over = await run(t, c, { tool: "rewrite", mode: "shorter", text: "some text here" });
  assert.equal(over.status, 429);
});
