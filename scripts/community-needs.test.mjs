import test from "node:test";
import assert from "node:assert/strict";
import { createNeedActions } from "../api/_needs.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createNeedActions]);
const post = (t, body) => t.json("need-post", { method: "POST", auth: "owner-secret", body });

test("only the owner posts needs; members see open ones", async () => {
  const t = make();
  const c = await signIn(t);
  assert.equal((await t.call("need-post", { method: "POST", cookie: c, body: { title: "x" } })).status, 401);
  assert.equal((await t.call("need-post", { method: "POST", auth: "owner-secret", body: { title: " " } })).status, 400);
  assert.equal((await t.call("needs")).status, 401);

  await post(t, { title: "Church website", for: "A church in Dubai", detail: "Five pages.", skills: ["Web", "Design", ""] });
  const { id } = await post(t, { title: "Sermon clips" });
  const { items } = await t.json("needs", { cookie: c });
  assert.deepEqual(items.map((n) => n.title), ["Sermon clips", "Church website"]);
  assert.deepEqual(items[1].skills, ["Web", "Design"]);
  assert.deepEqual([items[0].helpers, items[0].mine], [0, false]);

  await t.call("need-close", { method: "POST", auth: "owner-secret", body: { id } });
  assert.deepEqual((await t.json("needs", { cookie: c })).items.map((n) => n.title), ["Church website"]);
  assert.equal((await t.call("need-offer", { method: "POST", cookie: c, body: { id } })).status, 404);
});

test("a member offers to help and can withdraw; the owner sees who, members only see how many", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await post(t, { title: "Church website" });

  assert.deepEqual(await t.json("need-offer", { method: "POST", cookie: maria, body: { id } }), { mine: true });
  assert.equal(t.mail.at(-1).subject, "Offer to help: Church website");
  await t.json("need-offer", { method: "POST", cookie: jo, body: { id } });

  const [seen] = (await t.json("needs", { cookie: jo })).items;
  assert.deepEqual([seen.helpers, seen.mine], [2, true]);
  assert.equal(JSON.stringify(seen).includes("example.invalid"), false);

  assert.equal((await t.call("needs-admin", { cookie: jo })).status, 401);
  const [admin] = (await t.json("needs-admin", { auth: "owner-secret" })).items;
  assert.deepEqual(admin.helpers.map((h) => h.name).sort(), ["Jo Reyes", "Maria Santos"]);

  assert.deepEqual(await t.json("need-offer", { method: "POST", cookie: jo, body: { id } }), { mine: false });
  assert.equal((await t.json("needs", { cookie: maria })).items[0].helpers, 1);
});

test("offers are rate limited, since each one emails the owner; withdrawing is not", async () => {
  let ok = true;
  const t = setup([createNeedActions], { limit: async (name) => name !== "community-need-offer" || ok });
  const c = await signIn(t);
  const { id } = await post(t, { title: "Church website" });
  await t.call("need-offer", { method: "POST", cookie: c, body: { id } });
  ok = false;
  const sent = t.mail.length;
  assert.deepEqual(await t.json("need-offer", { method: "POST", cookie: c, body: { id } }), { mine: false });
  assert.equal((await t.call("need-offer", { method: "POST", cookie: c, body: { id } })).status, 429);
  assert.equal(t.mail.length, sent);
  assert.equal((await t.json("needs", { cookie: c })).items[0].helpers, 0);
});

test("closing a need deletes the list of who offered", async () => {
  const t = make();
  const c = await signIn(t);
  const { id } = await post(t, { title: "Church website" });
  await t.call("need-offer", { method: "POST", cookie: c, body: { id } });
  await t.call("need-close", { method: "POST", auth: "owner-secret", body: { id } });
  const [closed] = (await t.json("needs-admin", { auth: "owner-secret" })).items;
  assert.deepEqual([closed.closed, closed.helpers], [true, []]);
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("needhelp")), false);
});

test("closing a need credits the helpers the owner picks: points, a thank-you, and a met list", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await post(t, { title: "Church website", for: "A church in Dubai" });
  await t.call("need-offer", { method: "POST", cookie: maria, body: { id } });
  await t.call("need-offer", { method: "POST", cookie: jo, body: { id } });
  await t.call("need-close", { method: "POST", auth: "owner-secret", body: { id, helped: ["va@example.invalid", "stranger@example.invalid"] } });
  assert.equal(t.store.kv.get("community:v1:pts").get("va@example.invalid"), 20);
  const bell = (t.store.kv.get("community:v1:n:va@example.invalid") ?? []).map((r) => JSON.parse(r).text);
  assert.deepEqual(bell, ['Thank you for helping with "Church website"']);
  assert.equal((t.store.kv.get("community:v1:n:jo@example.invalid") ?? []).length, 0);
  const { met } = await t.json("needs", { cookie: jo });
  assert.deepEqual(met, [{ id, title: "Church website", for: "A church in Dubai", helped: 1 }]);
  assert.equal((await t.call("need-close", { method: "POST", auth: "owner-secret", body: { id } })).status, 400);
});
