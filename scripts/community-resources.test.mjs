import test from "node:test";
import assert from "node:assert/strict";
import { createResourceActions } from "../api/_resources.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const make = (opts) => setup([(ctx) => createResourceActions({ ...ctx, ownerEmail: OWNER })], opts);
const add = (t, cookie, body) => t.call("resource-add", { method: "POST", cookie, body });
const list = async (t, cookie) => (await t.json("resources", { cookie })).items;
const guide = { title: "Vite deploy guide", url: "https://example.invalid/vite", kind: "guide", note: "Short and clear." };

test("members add resources and see them newest first; signed-out callers are refused", async () => {
  const t = make();
  const c = await signIn(t);
  assert.equal((await t.call("resources")).status, 401);
  assert.equal((await add(t, undefined, guide)).status, 401);

  assert.equal((await add(t, c, guide)).status, 200);
  await add(t, c, { title: "Figma kit", url: "http://example.invalid/kit", kind: "template" });
  const items = await list(t, c);
  assert.deepEqual(items.map((r) => r.title), ["Figma kit", "Vite deploy guide"]);
  assert.deepEqual([items[1].url, items[1].kind, items[1].note, items[1].by, items[1].useful, items[1].mine], ["https://example.invalid/vite", "guide", "Short and clear.", "Maria Santos", 0, false]);
  // The poster's name shows; their email never leaves the server.
  assert.equal(JSON.stringify(items).includes("va@example.invalid"), false);
});

test("bad input is refused, never cut", async () => {
  const t = make();
  const c = await signIn(t);
  for (const bad of [
    { ...guide, title: " " },
    { ...guide, url: "" },
    { ...guide, url: "javascript:alert(1)" },
    { ...guide, url: "ftp://example.invalid" },
    { ...guide, url: `https://example.invalid/${"a".repeat(500)}` },
    { ...guide, kind: "spam" },
    { ...guide, title: "x".repeat(121) },
    { ...guide, note: "x".repeat(501) },
  ]) assert.equal((await add(t, c, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.deepEqual(await list(t, c), []);
});

test("useful toggles per member; members see the count, not who", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await (await add(t, maria, guide)).json();

  assert.deepEqual(await t.json("resource-useful", { method: "POST", cookie: maria, body: { id } }), { mine: true });
  await t.json("resource-useful", { method: "POST", cookie: jo, body: { id } });
  const [seen] = await list(t, jo);
  assert.deepEqual([seen.useful, seen.mine], [2, true]);
  assert.equal(JSON.stringify(seen).includes("jo@example.invalid"), false);

  assert.deepEqual(await t.json("resource-useful", { method: "POST", cookie: jo, body: { id } }), { mine: false });
  assert.equal((await list(t, maria))[0].useful, 1);
  assert.equal((await t.call("resource-useful", { method: "POST", cookie: jo, body: { id: "nope" } })).status, 404);
});

test("the poster or the owner deletes; nobody else can", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id: a } = await (await add(t, maria, guide)).json();
  const { id: b } = await (await add(t, maria, { ...guide, title: "Second" })).json();
  await t.call("resource-useful", { method: "POST", cookie: jo, body: { id: a } });

  assert.deepEqual((await list(t, maria)).map((r) => r.canDelete), [true, true]);
  assert.deepEqual((await list(t, jo)).map((r) => r.canDelete), [false, false]);
  assert.equal((await t.call("resource-delete", { method: "POST", cookie: jo, body: { id: a } })).status, 403);

  assert.equal((await t.call("resource-delete", { method: "POST", cookie: maria, body: { id: a } })).status, 200);
  assert.equal((await t.call("resource-delete", { method: "POST", cookie: owner, body: { id: b } })).status, 200);
  assert.deepEqual(await list(t, maria), []);
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("resource:") || k.includes("resuseful")), false);
});

test("only the owner pins; pinned resources come first", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await (await add(t, maria, guide)).json();
  await add(t, maria, { ...guide, title: "Newer" });

  assert.equal((await t.json("resources", { cookie: maria })).canPin, false);
  assert.equal((await t.json("resources", { cookie: owner })).canPin, true);
  assert.equal((await t.call("resource-pin", { method: "POST", cookie: maria, body: { id } })).status, 403);

  assert.deepEqual(await t.json("resource-pin", { method: "POST", cookie: owner, body: { id } }), { pinned: true });
  assert.deepEqual((await list(t, maria)).map((r) => [r.title, !!r.pinned]), [["Vite deploy guide", true], ["Newer", false]]);
  assert.deepEqual(await t.json("resource-pin", { method: "POST", cookie: owner, body: { id } }), { pinned: false });
  assert.deepEqual((await list(t, maria)).map((r) => r.title), ["Newer", "Vite deploy guide"]);
});

test("adding is rate limited; useful is not", async () => {
  let ok = true;
  const t = make({ limit: async (name) => name !== "community-resource-add" || ok });
  const c = await signIn(t);
  const { id } = await (await add(t, c, guide)).json();
  ok = false;
  assert.equal((await add(t, c, guide)).status, 429);
  assert.deepEqual(await t.json("resource-useful", { method: "POST", cookie: c, body: { id } }), { mine: true });
  assert.equal((await list(t, c)).length, 1);
});

test("members flag a broken link; only the owner sees the count and clears it", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await (await add(t, maria, guide)).json();
  for (const c of [jo, jo, maria]) assert.equal((await t.call("resource-report", { method: "POST", cookie: c, body: { id } })).status, 200);
  assert.deepEqual([(await list(t, jo))[0].broken, (await list(t, jo))[0].reportedByMe], [0, true]);
  assert.equal((await list(t, owner))[0].broken, 2);
  assert.equal((await t.call("resource-report-clear", { method: "POST", cookie: jo, body: { id } })).status, 403);
  await t.call("resource-report-clear", { method: "POST", cookie: owner, body: { id } });
  assert.equal((await list(t, owner))[0].broken, 0);
  await t.call("resource-report", { method: "POST", cookie: jo, body: { id } });
  await t.call("resource-delete", { method: "POST", cookie: maria, body: { id } });
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("resbroken:")), false);
});

test("the owner files resources into named collections", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await (await add(t, maria, guide)).json();
  const file = (cookie, name) => t.call("resource-collection", { method: "POST", cookie, body: { id, name } });
  assert.equal((await file(maria, "Starter kit")).status, 403);
  assert.equal((await file(owner, "x".repeat(41))).status, 400);
  assert.equal((await file(owner, " Starter kit ")).status, 200);
  assert.equal((await list(t, maria))[0].collection, "Starter kit");
  await file(owner, "");
  assert.equal((await list(t, maria))[0].collection, "");
});
