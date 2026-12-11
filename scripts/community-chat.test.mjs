import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { createChatActions } from "../api/_chat.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = (opts) => setup([createWorkspaceActions, createChatActions], opts);
const say = (t, cookie, body) => t.call("chat", { method: "POST", cookie, body });
const PNG_1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

test("members chat in one room, oldest first, newer-than polling", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await say(t, maria, { text: "Good morning" });
  const first = (await t.json("chat", { cookie: jo })).items;
  await say(t, jo, { text: "Morning!" });
  assert.deepEqual(first.map((m) => m.text), ["Good morning"]);
  const all = (await t.json("chat", { cookie: jo })).items;
  assert.deepEqual(all.map((m) => m.text), ["Good morning", "Morning!"]);
  assert.equal(all[1].mine, true);
  assert.equal(all[0].email, undefined);
  const newer = (await t.json("chat", { cookie: maria, query: `&after=${first[0].at}` })).items;
  assert.deepEqual(newer.map((m) => m.text), ["Morning!"]);
});

test("signed out, empty and too-fast messages are refused", async () => {
  const t = make({ limit: async (name) => name !== "community-chat" });
  assert.equal((await t.call("chat")).status, 401);
  const c = await signIn(t);
  assert.equal((await say(t, c, { text: " " })).status, 400);
  assert.equal((await say(t, c, { text: "hello" })).status, 429);
});

test("reactions toggle per member", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await (await say(t, maria, { text: "We shipped it" })).json();
  await t.call("chat-react", { method: "POST", cookie: jo, body: { id, emoji: "🎉" } });
  await t.call("chat-react", { method: "POST", cookie: maria, body: { id, emoji: "🎉" } });
  let [m] = (await t.json("chat", { cookie: jo })).items;
  assert.deepEqual(m.reactions, [{ emoji: "🎉", count: 2, mine: true }]);
  await t.call("chat-react", { method: "POST", cookie: jo, body: { id, emoji: "🎉" } });
  [m] = (await t.json("chat", { cookie: jo })).items;
  assert.deepEqual(m.reactions, [{ emoji: "🎉", count: 1, mine: false }]);
  assert.equal((await t.call("chat-react", { method: "POST", cookie: jo, body: { id, emoji: "💩" } })).status, 400);
});

test("mentioning a recent speaker by first name notifies them", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await say(t, jo, { text: "Anyone used GHL workflows?" });
  await say(t, maria, { text: "@Jo yes, daily" });
  const n = await t.json("notifications", { cookie: jo });
  assert.equal(n.items[0].kind, "mention");
  assert.equal(n.items[0].href, "/workspace/chat");
});

test("images are small and served back; edits and deletes are the writer's or owner's", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  assert.equal((await say(t, maria, { text: "", image: "data:text/plain;base64,aGk=" })).status, 400);
  const { id } = await (await say(t, maria, { text: "", image: PNG_1x1 })).json();
  const [m] = (await t.json("chat", { cookie: jo })).items;
  assert.equal(m.image, true);
  const img = await t.call("chat-image", { cookie: jo, query: `&id=${id}` });
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal((await t.call("chat-edit", { method: "POST", cookie: jo, body: { id, text: "hijack" } })).status, 403);
  assert.equal((await t.call("chat-edit", { method: "POST", cookie: maria, body: { id, text: "My setup" } })).status, 200);
  assert.equal((await t.json("chat", { cookie: jo })).items[0].edited, true);
  assert.equal((await t.call("chat-delete", { method: "POST", cookie: jo, body: { id } })).status, 403);
  assert.equal((await t.call("chat-delete", { method: "POST", auth: "owner-secret", body: { id } })).status, 200);
  const [gone] = (await t.json("chat", { cookie: jo })).items;
  assert.equal(gone.deleted, true);
  assert.equal(gone.text, "");
  assert.equal((await t.call("chat-image", { cookie: jo, query: `&id=${id}` })).status, 404);
});
