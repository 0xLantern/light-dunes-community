import test from "node:test";
import assert from "node:assert/strict";
import { createPeopleActions } from "../api/_people.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { createModerationActions } from "../api/_moderation.ts";
import { setup, signIn } from "./community-test-kit.mjs";
import { K } from "../api/_community.ts";

const make = (opts) => setup([createPeopleActions, createWorkspaceActions, createModerationActions], opts);
const bell = (t, email) => (t.store.kv.get(`${K}n:${email}`) ?? []).map((r) => JSON.parse(r).text);
const codeOf = async (t, cookie) => (await t.json("profile", { cookie })).profile.code;
const as = (t, cookie, action, body) => t.call(action, { method: "POST", cookie, body });

test("direct messages: threads, unread, one bell notice per unread stretch, no emails", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const [mc, jc] = [await codeOf(t, maria), await codeOf(t, jo)];
  assert.equal((await as(t, maria, "dm-send", { code: mc, text: "me" })).status, 400);
  assert.equal((await as(t, maria, "dm-send", { code: "zzzz", text: "x" })).status, 404);
  assert.equal((await as(t, maria, "dm-send", { code: jc, text: " " })).status, 400);
  await as(t, maria, "dm-send", { code: jc, text: "Hi Jo" });
  await as(t, maria, "dm-send", { code: jc, text: "Are you free?" });
  assert.deepEqual(bell(t, "jo@example.invalid"), ["New message from Maria Santos"]);
  const threads = await t.json("dm-threads", { cookie: jo });
  assert.deepEqual(threads.items.map((x) => [x.name, x.code, x.unread]), [["Maria Santos", mc, true]]);
  const convo = await t.json("dm", { cookie: jo, query: `&code=${mc}` });
  assert.deepEqual(convo.items.map((m) => [m.text, m.mine]), [["Hi Jo", false], ["Are you free?", false]]);
  assert.equal(JSON.stringify([threads, convo]).includes("example.invalid"), false);
  assert.equal((await t.json("dm-threads", { cookie: jo })).items[0].unread, false);
  await as(t, maria, "dm-send", { code: jc, text: "Again" });
  assert.equal(bell(t, "jo@example.invalid").length, 2);
});

test("blocking stops messages both ways; reporting blocks and reaches the owner", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const [mc, jc] = [await codeOf(t, maria), await codeOf(t, jo)];
  await as(t, maria, "dm-send", { code: jc, text: "Spam spam" });
  assert.deepEqual(await (await as(t, jo, "dm-block", { code: mc, on: true })).json(), { blocked: true });
  assert.equal((await as(t, maria, "dm-send", { code: jc, text: "Hello?" })).status, 403);
  assert.equal((await as(t, jo, "dm-send", { code: mc, text: "x" })).status, 400);
  await as(t, jo, "dm-block", { code: mc, on: false });
  assert.deepEqual(await (await as(t, jo, "dm-report", { code: mc, reason: "Spam" })).json(), { ok: true, blocked: true });
  assert.equal((await t.call("dm-reports", { cookie: jo })).status, 401);
  const { items } = await (await t.call("dm-reports", { auth: "owner-secret" })).json();
  assert.deepEqual(items.map((r) => [r.by, r.against, r.reason, r.messages.map((m) => m.from + ": " + m.text)]), [["Jo Reyes", "Maria Santos", "Spam", ["Maria Santos: Spam spam"]]]);
  assert.equal(JSON.stringify(items).includes("example.invalid"), false);
  assert.equal((await t.call("dm-report-dismiss", { method: "POST", auth: "owner-secret", body: { id: items[0].id } })).status, 200);
  assert.equal((await (await t.call("dm-reports", { auth: "owner-secret" })).json()).items.length, 0);
});

test("mentor requests go only to members open to mentoring, by email and bell", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const jc = await codeOf(t, jo);
  assert.equal((await as(t, maria, "mentor-ask", { code: jc, message: "Help with Flutter?" })).status, 404);
  const saved = await (await as(t, jo, "profile", { name: "Jo Reyes", headline: "Flutter dev", mentor: true })).json();
  assert.equal(saved.profile.mentor, true);
  const { items } = await t.json("members", { cookie: maria });
  assert.equal(items.find((m) => m.code === jc).mentor, true);
  assert.equal((await as(t, maria, "mentor-ask", { code: jc, message: " " })).status, 400);
  const before = t.mail.length;
  assert.equal((await as(t, maria, "mentor-ask", { code: jc, message: "Help with Flutter?" })).status, 200);
  assert.deepEqual(t.mail.slice(before).map((m) => [m.to, m.subject]), [["jo@example.invalid", "Light Dunes: Maria Santos would like you to mentor them"]]);
  assert.deepEqual(bell(t, "jo@example.invalid"), ["Maria Santos asked you to mentor them (check your email)"]);
  // A later profile save without the flag keeps it on.
  assert.equal((await (await as(t, jo, "profile", { name: "Jo Reyes" })).json()).profile.mentor, true);
});

test("a new member gets a welcome buddy from the volunteers, once", async () => {
  const t = make();
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const maria = await signIn(t);
  assert.deepEqual(await (await as(t, maria, "buddy-check", {})).json(), { buddy: null });
  await as(t, jo, "profile", { name: "Jo Reyes", buddy: true });
  const { buddy } = await (await as(t, maria, "buddy-check", {})).json();
  assert.equal(buddy.name, "Jo Reyes");
  assert.deepEqual(bell(t, "jo@example.invalid"), ["Say hello to Maria Santos, who just joined. You're their welcome buddy."]);
  assert.deepEqual(bell(t, "va@example.invalid"), ["Jo Reyes is your welcome buddy. Say hello!"]);
  await as(t, maria, "buddy-check", {});
  assert.equal(bell(t, "jo@example.invalid").length, 1);
});
