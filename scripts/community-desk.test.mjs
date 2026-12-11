import test from "node:test";
import assert from "node:assert/strict";
import { createDeskActions } from "../api/_desk.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createDeskActions]);

test("each desk kind saves and loads per member", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const empty = await t.json("desk", { cookie: maria, query: "&kind=board" });
  assert.deepEqual(empty, { data: null, version: 0 });
  const saved = await t.json("desk", { method: "POST", cookie: maria, body: { kind: "board", version: 0, data: { cards: [{ id: "a", title: "Send invoice", column: "todo" }] } } });
  assert.equal(saved.version, 1);
  const back = await t.json("desk", { cookie: maria, query: "&kind=board" });
  assert.equal(back.data.cards[0].title, "Send invoice");
  assert.deepEqual(await t.json("desk", { cookie: jo, query: "&kind=board" }), { data: null, version: 0 });
});

test("a stale save is refused so two tabs don't overwrite each other", async () => {
  const t = make();
  const c = await signIn(t);
  await t.json("desk", { method: "POST", cookie: c, body: { kind: "links", version: 0, data: { links: [] } } });
  const stale = await t.call("desk", { method: "POST", cookie: c, body: { kind: "links", version: 0, data: { links: [{ title: "x" }] } } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).version, 1);
});

test("unknown kinds, oversized data and signed-out calls are refused", async () => {
  const t = make();
  assert.equal((await t.call("desk", { query: "&kind=board" })).status, 401);
  const c = await signIn(t);
  assert.equal((await t.call("desk", { cookie: c, query: "&kind=secrets" })).status, 400);
  const big = { kind: "sheet", version: 0, data: { cells: "x".repeat(1_100_000) } };
  assert.equal((await t.call("desk", { method: "POST", cookie: c, body: big })).status, 413);
  assert.equal((await t.call("desk", { method: "POST", cookie: c, body: { kind: "sheet", version: 0, data: "not an object" } })).status, 400);
});
