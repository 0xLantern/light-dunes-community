import test from "node:test";
import assert from "node:assert/strict";
import { createPrayerActions } from "../api/_prayer.ts";
import { setup, signIn } from "./community-test-kit.mjs";
import { K } from "../api/_community.ts";
const bell = (t, email) => (t.store.kv.get(`${K}n:${email}`) ?? []).map((r) => JSON.parse(r));

const OWNER = "owner@example.invalid";
const make = (opts) => setup([(ctx) => createPrayerActions({ ...ctx, ownerEmail: OWNER })], opts);
const ask = (t, cookie, body) => t.call("prayer-add", { method: "POST", cookie, body });
const list = async (t, cookie) => (await t.json("prayers", { cookie })).items;

test("members post requests, named or anonymous; emails never reach the browser", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  assert.equal((await t.call("prayers")).status, 401);
  assert.equal((await ask(t, undefined, { text: "x" })).status, 401);
  assert.equal((await ask(t, maria, { text: " " })).status, 400);
  assert.equal((await ask(t, maria, { text: "x".repeat(501) })).status, 400);

  await ask(t, maria, { text: "For my dad's surgery on Monday." });
  await ask(t, maria, { text: "Wisdom for a hard decision.", anon: true });
  const items = await list(t, jo);
  assert.deepEqual(items.map((p) => [p.text, p.by]), [["Wisdom for a hard decision.", null], ["For my dad's surgery on Monday.", "Maria Santos"]]);
  assert.deepEqual([items[1].praying, items[1].mine, items[1].canDelete], [0, false, false]);
  const raw = JSON.stringify(items);
  assert.equal(raw.includes("example.invalid"), false);
});

test("praying toggles; members see the count, not who", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await (await ask(t, maria, { text: "Peace at work." })).json();
  assert.deepEqual(await t.json("prayer-praying", { method: "POST", cookie: jo, body: { id } }), { mine: true });
  await t.json("prayer-praying", { method: "POST", cookie: maria, body: { id } });
  const [p] = await list(t, jo);
  assert.deepEqual([p.praying, p.mine], [2, true]);
  assert.deepEqual(await t.json("prayer-praying", { method: "POST", cookie: jo, body: { id } }), { mine: false });
  assert.equal((await list(t, maria))[0].praying, 1);
  assert.equal((await t.call("prayer-praying", { method: "POST", cookie: jo, body: { id: "nope" } })).status, 404);
});

test("the poster or the owner deletes, even an anonymous request; nobody else can", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id: a } = await (await ask(t, maria, { text: "One", anon: true })).json();
  const { id: b } = await (await ask(t, maria, { text: "Two" })).json();
  await t.call("prayer-praying", { method: "POST", cookie: jo, body: { id: a } });

  assert.deepEqual((await list(t, maria)).map((p) => p.canDelete), [true, true]);
  assert.equal((await t.call("prayer-delete", { method: "POST", cookie: jo, body: { id: a } })).status, 403);
  assert.equal((await t.call("prayer-delete", { method: "POST", cookie: maria, body: { id: a } })).status, 200);
  assert.equal((await t.call("prayer-delete", { method: "POST", cookie: owner, body: { id: b } })).status, 200);
  assert.deepEqual(await list(t, maria), []);
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("prayer:") || k.includes("praying:")), false);
});

test("only the newest 100 are kept; older ones are deleted with their counts", async () => {
  const t = make();
  const c = await signIn(t);
  const { id: first } = await (await ask(t, c, { text: "first" })).json();
  await t.call("prayer-praying", { method: "POST", cookie: c, body: { id: first } });
  for (let i = 0; i < 100; i++) await ask(t, c, { text: `n${i}` });
  const items = await list(t, c);
  assert.equal(items.length, 100);
  assert.equal(items.some((p) => p.text === "first"), false);
  assert.equal([...t.store.kv.keys()].some((k) => k.endsWith(`:${first}`)), false);
});

test("posting is rate limited; praying is not", async () => {
  let ok = true;
  const t = make({ limit: async (name) => name !== "community-prayer-add" || ok });
  const c = await signIn(t);
  const { id } = await (await ask(t, c, { text: "Strength." })).json();
  ok = false;
  assert.equal((await ask(t, c, { text: "Again." })).status, 429);
  assert.deepEqual(await t.json("prayer-praying", { method: "POST", cookie: c, body: { id } }), { mine: true });
});

test("praying tells the poster once per person, without a name; your own request is silent", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await (await ask(t, maria, { text: "Peace at work." })).json();
  await t.call("prayer-praying", { method: "POST", cookie: maria, body: { id } });
  assert.deepEqual(bell(t, "va@example.invalid"), []);

  for (let i = 0; i < 3; i++) await t.call("prayer-praying", { method: "POST", cookie: jo, body: { id } });
  const notes = bell(t, "va@example.invalid");
  assert.deepEqual(notes.map((n) => [n.kind, n.text, n.href]), [["prayer", "Someone is praying for your request", "/workspace/prayer"]]);
  assert.equal(JSON.stringify(notes).includes("Jo"), false);

  await t.call("prayer-delete", { method: "POST", cookie: maria, body: { id } });
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("prayednotice")), false);
});

test("members send short encouragements; the poster hears, emails stay private", async () => {
  let ok = true;
  const t = make({ limit: async (name) => name !== "community-prayer-encourage" || ok });
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await (await ask(t, maria, { text: "Exams this week." })).json();
  const enc = (cookie, text) => t.call("prayer-encourage", { method: "POST", cookie, body: { id, text } });
  assert.equal((await enc(jo, " ")).status, 400);
  assert.equal((await enc(jo, "x".repeat(301))).status, 400);
  assert.equal((await enc(jo, "You've got this.")).status, 200);
  assert.equal((await enc(maria, "Thank you!")).status, 200);
  const [p] = await list(t, jo);
  assert.deepEqual(p.encouragements.map((e) => [e.by, e.text, e.mine]), [["Jo Reyes", "You've got this.", true], ["Maria Santos", "Thank you!", false]]);
  assert.equal(JSON.stringify(p).includes("example.invalid"), false);
  assert.deepEqual(bell(t, "va@example.invalid").filter((n) => n.text.includes("encourage")).length, 1);
  ok = false;
  assert.equal((await enc(jo, "Again")).status, 429);
  await t.call("prayer-delete", { method: "POST", cookie: maria, body: { id } });
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("enc:")), false);
});

test("marking answered can carry a short testimony, cleared when unmarked", async () => {
  const t = make();
  const maria = await signIn(t);
  const { id } = await (await ask(t, maria, { text: "A new job." })).json();
  assert.equal((await t.call("prayer-answered", { method: "POST", cookie: maria, body: { id, note: "x".repeat(301) } })).status, 400);
  assert.deepEqual(await t.json("prayer-answered", { method: "POST", cookie: maria, body: { id, note: "Started Monday!" } }), { answered: true, note: "Started Monday!" });
  assert.equal((await list(t, maria))[0].note, "Started Monday!");
  await t.call("prayer-answered", { method: "POST", cookie: maria, body: { id } });
  assert.equal((await list(t, maria))[0].note, "");
});

test("only the poster marks a request answered; those praying hear once", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await (await ask(t, maria, { text: "A new job." })).json();
  await t.call("prayer-praying", { method: "POST", cookie: jo, body: { id } });
  await t.call("prayer-praying", { method: "POST", cookie: maria, body: { id } });
  assert.deepEqual([(await list(t, maria))[0].canAnswer, (await list(t, jo))[0].canAnswer], [true, false]);

  assert.equal((await t.call("prayer-answered", { method: "POST", cookie: jo, body: { id } })).status, 403);
  assert.equal((await t.call("prayer-answered", { method: "POST", cookie: owner, body: { id } })).status, 403);
  assert.deepEqual(await t.json("prayer-answered", { method: "POST", cookie: maria, body: { id } }), { answered: true, note: "" });
  assert.equal((await list(t, jo))[0].answered, true);
  const answered = (email) => bell(t, email).filter((n) => n.text.includes("answered"));
  assert.deepEqual(answered("jo@example.invalid").map((n) => [n.kind, n.href]), [["prayer", "/workspace/prayer"]]);
  assert.deepEqual(answered("va@example.invalid"), []);

  // Undoing and redoing doesn't ring again.
  assert.deepEqual(await t.json("prayer-answered", { method: "POST", cookie: maria, body: { id } }), { answered: false, note: "" });
  await t.call("prayer-answered", { method: "POST", cookie: maria, body: { id } });
  assert.equal(answered("jo@example.invalid").length, 1);
});

test("remind me tomorrow: the bell rings once when it's due; pressing again cancels", async () => {
  let clock = 1_800_000_000_000;
  const t = setup([(ctx) => createPrayerActions({ ...ctx, ownerEmail: OWNER, now: () => clock })]);
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await (await ask(t, jo, { text: "Exams" })).json();
  const { id: other } = await (await ask(t, jo, { text: "Visa" })).json();
  assert.deepEqual(await t.json("prayer-remind", { method: "POST", cookie: maria, body: { id } }), { reminder: true });
  assert.deepEqual(await t.json("prayer-remind", { method: "POST", cookie: maria, body: { id: other } }), { reminder: true });
  assert.deepEqual(await t.json("prayer-remind", { method: "POST", cookie: maria, body: { id: other } }), { reminder: false });
  assert.deepEqual((await list(t, maria)).map((p) => p.reminder), [false, true]);
  const check = () => t.call("prayer-remind-check", { method: "POST", cookie: maria, body: {} });
  await check();
  assert.equal(bell(t, "va@example.invalid").length, 0);
  clock += 86400_000;
  await check();
  await check();
  assert.deepEqual(bell(t, "va@example.invalid").map((n) => n.text), ["Reminder: a request you wanted to pray for today"]);
  assert.deepEqual((await list(t, maria)).map((p) => p.reminder), [false, false]);
});

test("prayer partners: the first two who ask are paired for a month; either can end it", async () => {
  let clock = 1_800_000_000_000;
  const t = setup([(ctx) => createPrayerActions({ ...ctx, ownerEmail: OWNER, now: () => clock })]);
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const partner = (cookie, on) => t.json("prayer-partner", { method: "POST", cookie, body: { on } });
  assert.deepEqual(await t.json("prayer-partner", { cookie: maria }), { status: "none" });
  assert.deepEqual(await partner(maria, true), { status: "waiting" });
  assert.deepEqual(await t.json("prayer-partner", { cookie: maria }), { status: "waiting" });
  assert.deepEqual(await partner(jo, true), { status: "paired" });
  const mine = await t.json("prayer-partner", { cookie: maria });
  assert.equal(mine.status, "paired");
  assert.equal(mine.partner.name, "Jo Reyes");
  assert.equal(JSON.stringify(mine).includes("example.invalid"), false);
  assert.deepEqual(bell(t, "va@example.invalid").map((n) => n.text), ["You have a prayer partner for this month: Jo Reyes"]);
  assert.deepEqual(await partner(jo, false), { status: "none" });
  assert.deepEqual(await t.json("prayer-partner", { cookie: maria }), { status: "none" });
  await partner(maria, true);
  await partner(jo, true);
  clock += 31 * 86400_000;
  assert.deepEqual(await t.json("prayer-partner", { cookie: maria }), { status: "none" });
});
