import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AI_DAILY_LIMIT, createAiActions } from "../api/_ai.ts";
import { createStudyActions } from "../api/_study.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const index = JSON.parse(readFileSync(new URL("../api/bible-index.json", import.meta.url), "utf8"));
const draft = {
  answer: "The love of money, not money, is called a root of evil.",
  views: "",
  in_scope: true,
  references: [
    { book: "1 Timothy", chapter: 6, verse_start: 10, verse_end: 10, why: "The wording Paul uses" },
    { book: "Hezekiah", chapter: 1, verse_start: 1, verse_end: 1, why: "not a book" },
  ],
};

function make(reply = async () => draft) {
  const asked = [];
  const study = async (q) => { asked.push(q); return reply(q); };
  const t = setup([(ctx) => createAiActions({ ...ctx, generate: async () => "x" }), (ctx) => createStudyActions({ ...ctx, index, study })]);
  return { t, asked };
}
const ask = (t, cookie, body) => t.call("study", { method: "POST", cookie, body });
const QUESTION = "Does the Bible say money is the root of all evil?";

test("an answer comes back with checked references, the translation and the shared quota", async () => {
  const { t, asked } = make();
  const c = await signIn(t);
  const res = await (await ask(t, c, { question: QUESTION })).json();
  assert.equal(asked[0], QUESTION);
  assert.equal(res.answer, draft.answer);
  assert.equal(res.references.length, 1);
  assert.equal(res.references[0].osis, "1Tim");
  assert.equal(res.version, "BSB");
  assert.equal(res.translation, "Berean Standard Bible");
  assert.ok(res.credit.length > 0);
  assert.equal(res.used, 1);
  assert.equal(res.limit, AI_DAILY_LIMIT);
  assert.deepEqual(await t.json("ai-quota", { cookie: c }), { used: 1, limit: AI_DAILY_LIMIT });
});

test("the response carries no verse text field", async () => {
  const { t } = make();
  const c = await signIn(t);
  const res = await (await ask(t, c, { question: QUESTION })).json();
  assert.deepEqual(Object.keys(res).sort(), ["answer", "credit", "in_scope", "limit", "references", "translation", "used", "version", "views"]);
  assert.deepEqual(Object.keys(res.references[0]).sort(), ["book", "chapter", "osis", "verse_end", "verse_start", "verses", "why"]);
});

test("KJV can be chosen; an unknown version falls back to BSB", async () => {
  const { t } = make();
  const c = await signIn(t);
  assert.equal((await (await ask(t, c, { question: QUESTION, version: "KJV" })).json()).version, "KJV");
  assert.equal((await (await ask(t, c, { question: QUESTION, version: "NIV" })).json()).version, "BSB");
});

test("bad questions are refused before the quota is counted", async () => {
  const { t, asked } = make();
  const c = await signIn(t);
  for (const question of ["", "   ", "why?", "x".repeat(501), 42, undefined]) assert.equal((await ask(t, c, { question })).status, 400, String(question));
  assert.deepEqual(await t.json("ai-quota", { cookie: c }), { used: 0, limit: AI_DAILY_LIMIT });
  assert.equal(asked.length, 0);
});

test("signed out is 401, GET is 405, a spent quota is 429", async () => {
  const { t } = make();
  assert.equal((await ask(t, undefined, { question: QUESTION })).status, 401);
  const c = await signIn(t);
  assert.equal((await t.call("study", { cookie: c })).status, 405);
  for (let i = 0; i < AI_DAILY_LIMIT; i++) await ask(t, c, { question: QUESTION });
  assert.equal((await ask(t, c, { question: QUESTION })).status, 429);
});

test("a wrong-shaped or failed model reply is a 502 with the fixed line", async () => {
  for (const reply of [async () => null, async () => "text", async () => ({ answer: 5 }), async () => ({}), async () => { throw new Error("down"); }]) {
    const { t } = make(reply);
    const c = await signIn(t);
    const res = await ask(t, c, { question: QUESTION });
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error, "The helper didn't answer. Try again in a moment.");
  }
});

test("out of scope returns the one-line reply and no references", async () => {
  const { t } = make(async () => ({ answer: "I can only help with Bible study questions.", views: "", in_scope: false, references: draft.references }));
  const c = await signIn(t);
  const res = await (await ask(t, c, { question: "What is the best laptop?" })).json();
  assert.equal(res.in_scope, false);
  assert.deepEqual(res.references, []);
  assert.equal(res.used, 1);
});

test("answer and views are cut to 1500 and 600 characters", async () => {
  const { t } = make(async () => ({ ...draft, answer: "a".repeat(3000), views: "v".repeat(3000) }));
  const c = await signIn(t);
  const res = await (await ask(t, c, { question: QUESTION })).json();
  assert.equal(res.answer.length, 1500);
  assert.equal(res.views.length, 600);
});

test("the question is never stored in Redis", async () => {
  const { t } = make();
  const c = await signIn(t);
  await ask(t, c, { question: "A very private question about my marriage" });
  for (const [k, v] of t.store.kv) assert.doesNotMatch(`${k} ${typeof v === "string" ? v : JSON.stringify([...v])}`, /private question/);
});

test("a failed model reply logs no part of the answer or the question", async () => {
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(" "));
  try {
    const { t } = make(async () => { JSON.parse('The love of money is a root of evil, says my private question'); });
    const c = await signIn(t);
    assert.equal((await ask(t, c, { question: "A private question about money" })).status, 502);
  } finally {
    console.error = orig;
  }
  assert.ok(logged.length > 0);
  for (const line of logged) assert.doesNotMatch(line, /love o|private|money/i);
});
