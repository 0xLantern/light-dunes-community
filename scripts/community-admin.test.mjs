import test from "node:test";
import assert from "node:assert/strict";
import { createAdminActions } from "../api/_admin.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { createFeedActions } from "../api/_feed.ts";
import { createPrayerActions } from "../api/_prayer.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createAdminActions, createWorkspaceActions, createFeedActions, createPrayerActions]);
const as = (t, cookie, action, body) => t.call(action, { method: "POST", cookie, body });
const owner = { auth: "owner-secret" };

test("the owner lists members with join and last-seen times", async () => {
  const t = make();
  const maria = await signIn(t);
  await signIn(t, "jo@example.invalid", "Jo Reyes");
  assert.equal((await t.call("members-admin", { cookie: maria })).status, 401);
  await t.call("notifications", { cookie: maria });
  const { items } = await t.json("members-admin", owner);
  const byName = Object.fromEntries(items.map((m) => [m.name, m]));
  assert.equal(typeof byName["Maria Santos"].joined, "number");
  assert.equal(typeof byName["Maria Santos"].seen, "number");
  assert.equal(byName["Jo Reyes"].seen, null);
  assert.equal(byName["Jo Reyes"].suspended, false);
  assert.equal(JSON.stringify(items).includes("@"), true, "the owner sees emails to act on");
});

test("a suspended member can read but not post, until unsuspended", async () => {
  const t = make();
  const maria = await signIn(t);
  await as(t, maria, "post", { text: "Hello everyone" });
  const res = await t.call("member-suspend", { method: "POST", ...owner, body: { email: "va@example.invalid", on: true } });
  assert.deepEqual(await res.json(), { suspended: true });

  const blocked = await as(t, maria, "post", { text: "Another one" });
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /suspended/i);
  assert.equal((await as(t, maria, "prayer-add", { text: "Pray for me" })).status, 403);
  assert.equal((await t.call("feed", { cookie: maria })).status, 200);
  assert.equal((await as(t, maria, "notifications-read", {})).status, 200);
  assert.equal((await t.json("members-admin", owner)).items[0].suspended, true);

  await t.call("member-suspend", { method: "POST", ...owner, body: { email: "va@example.invalid", on: false } });
  assert.equal((await as(t, maria, "post", { text: "Back again" })).status, 200);
  const log = t.store.kv.get("community:v1:audit");
  assert.equal(log.filter((e) => /suspend/i.test(e)).length, 2);
});

test("activity counts new members, posts and prayers per week for 12 weeks", async () => {
  const t = make();
  const maria = await signIn(t);
  await signIn(t, "jo@example.invalid", "Jo Reyes");
  await as(t, maria, "post", { text: "First post" });
  await as(t, maria, "post", { text: "Second post" });
  await as(t, maria, "prayer-add", { text: "A request" });
  assert.equal((await t.call("activity", { cookie: maria })).status, 401);
  const { weeks } = await t.json("activity", owner);
  assert.equal(weeks.length, 12);
  const last = weeks.at(-1);
  assert.deepEqual([last.members, last.posts, last.prayers, last.rsvps], [2, 2, 1, 0]);
  assert.equal(weeks.slice(0, -1).every((w) => w.members + w.posts + w.prayers === 0), true);
});
