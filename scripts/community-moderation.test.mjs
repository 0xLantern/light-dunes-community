import test from "node:test";
import assert from "node:assert/strict";
import { createModerationActions } from "../api/_moderation.ts";
import { createPrayerActions } from "../api/_prayer.ts";
import { createResourceActions } from "../api/_resources.ts";
import { createSkillActions } from "../api/_skills.ts";
import { createEventActions } from "../api/_events.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const make = (opts) => setup([
  (ctx) => createModerationActions(ctx),
  (ctx) => createPrayerActions({ ...ctx, ownerEmail: OWNER }),
  (ctx) => createResourceActions({ ...ctx, ownerEmail: OWNER }),
  (ctx) => createSkillActions({ ...ctx, ownerEmail: OWNER }),
  (ctx) => createEventActions({ ...ctx, ownerEmail: OWNER }),
], opts);
const admin = (t, action, body) => t.call(action, body ? { method: "POST", auth: "owner-secret", body } : { auth: "owner-secret" });

test("members report prayers and resources; the owner sees and dismisses them", async () => {
  let ok = true;
  const t = make({ limit: async (name) => name !== "community-report" || ok });
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id: pid } = await t.json("prayer-add", { method: "POST", cookie: maria, body: { text: "Something odd" } });
  const { id: rid } = await t.json("resource-add", { method: "POST", cookie: maria, body: { title: "Spammy", url: "https://example.invalid/x", kind: "tool" } });
  const report = (cookie, body) => t.call("item-report", { method: "POST", cookie, body });

  assert.equal((await report(undefined, { kind: "prayer", id: pid })).status, 401);
  assert.equal((await report(jo, { kind: "post", id: pid })).status, 400);
  assert.equal((await report(jo, { kind: "prayer", id: "nope" })).status, 404);
  assert.equal((await report(jo, { kind: "prayer", id: pid, reason: "Not a prayer" })).status, 200);
  assert.equal((await report(jo, { kind: "prayer", id: pid })).status, 200);
  assert.equal((await report(jo, { kind: "resource", id: rid })).status, 200);

  assert.equal((await t.call("item-reports", { cookie: jo })).status, 401);
  const { items } = await (await admin(t, "item-reports")).json();
  assert.deepEqual(items.map((r) => [r.kind, r.text, r.by, r.reason]), [["resource", "Spammy", "Jo Reyes", ""], ["prayer", "Something odd", "Jo Reyes", "Not a prayer"]]);
  assert.equal(JSON.stringify(items).includes("example.invalid"), false);

  assert.equal((await admin(t, "item-report-dismiss", { id: items[0].id })).status, 200);
  assert.equal((await (await admin(t, "item-reports")).json()).items.length, 1);
  ok = false;
  assert.equal((await report(maria, { kind: "resource", id: rid })).status, 429);
});

test("owner actions land in the audit log, newest first; members' own actions don't", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  await t.json("skill-save", { method: "POST", cookie: maria, body: { title: "Design" } });
  const { code } = (await t.json("skills", { cookie: maria })).mine;
  await admin(t, "skill-verify", { code, verified: true });
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Lunch", at: 1_900_000_000_000 } });
  await t.call("event-delete", { method: "POST", cookie: owner, body: { id } });
  const { id: rid } = await t.json("resource-add", { method: "POST", cookie: maria, body: { title: "Kit", url: "https://example.invalid/k", kind: "tool" } });
  await t.call("resource-pin", { method: "POST", cookie: owner, body: { id: rid } });
  await t.call("resource-delete", { method: "POST", cookie: owner, body: { id: rid } });
  const { id: pid } = await t.json("prayer-add", { method: "POST", cookie: maria, body: { text: "Mine" } });
  await t.call("prayer-delete", { method: "POST", cookie: maria, body: { id: pid } });

  assert.equal((await t.call("audit", { cookie: owner })).status, 401);
  const { items } = await (await admin(t, "audit")).json();
  assert.deepEqual(items.map((a) => a.what), [
    'Deleted the resource "Kit"', 'Pinned the resource "Kit"', 'Deleted the event "Lunch"', 'Posted the event "Lunch"', "Verified the Skills listing of Maria Santos",
  ]);
  assert.equal(JSON.stringify(items).includes("example.invalid"), false);
});
