import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { createFeedActions } from "../api/_feed.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = (opts) => setup([createWorkspaceActions, createFeedActions], opts);
const post = (t, cookie, text) => t.json("post", { method: "POST", cookie, body: { text } });

test("members post, others see it newest first with author details", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await post(t, maria, "First post from Maria");
  await post(t, jo, "Then Jo says hello");
  const { items } = await t.json("feed", { cookie: maria });
  assert.deepEqual(items.map((p) => p.text), ["Then Jo says hello", "First post from Maria"]);
  assert.equal(items[0].name, "Jo Reyes");
  assert.equal(items[0].mine, false);
  assert.equal(items[1].mine, true);
  assert.equal(items[0].email, undefined);
});

test("empty or signed-out posts are refused", async () => {
  const t = make();
  assert.equal((await t.call("post", { method: "POST", body: { text: "hello there" } })).status, 401);
  assert.equal((await t.call("feed")).status, 401);
  const c = await signIn(t);
  assert.equal((await t.call("post", { method: "POST", cookie: c, body: { text: "  " } })).status, 400);
});

test("posting is rate limited", async () => {
  const t = make({ limit: async (name) => name !== "community-post" });
  const c = await signIn(t);
  assert.equal((await t.call("post", { method: "POST", cookie: c, body: { text: "one too many" } })).status, 429);
});

test("likes toggle once per member and give the author a point", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await post(t, maria, "Like this");
  assert.equal((await t.json("like", { method: "POST", cookie: jo, body: { id } })).liked, true);
  assert.equal((await t.json("like", { method: "POST", cookie: jo, body: { id } })).liked, false);
  await t.json("like", { method: "POST", cookie: jo, body: { id } });
  const [p] = (await t.json("feed", { cookie: jo })).items;
  assert.equal(p.likes, 1);
  assert.equal(p.liked, true);
  const board = (await t.json("leaderboard", { cookie: jo })).items;
  // Maria: 5 for the post + 1 for the like. Jo: nothing yet.
  assert.equal(board[0].name, "Maria Santos");
  assert.equal(board[0].points, 6);
});

test("comments notify the post's author and can be deleted by their writer", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await post(t, maria, "Question for everyone");
  const c = await t.json("comment", { method: "POST", cookie: jo, body: { post: id, text: "My answer" } });
  const thread = await t.json("post", { cookie: maria, query: `&id=${id}` });
  assert.equal(thread.post.comments, 1);
  assert.equal(thread.comments[0].text, "My answer");
  const n = await t.json("notifications", { cookie: maria });
  assert.equal(n.items[0].kind, "comment");
  assert.equal(n.items[0].href, `/workspace/feed/${id}`);
  assert.equal((await t.call("comment-delete", { method: "POST", cookie: maria, body: { id: c.id } })).status, 403);
  assert.equal((await t.call("comment-delete", { method: "POST", cookie: jo, body: { id: c.id } })).status, 200);
  assert.equal((await t.json("post", { cookie: maria, query: `&id=${id}` })).comments.length, 0);
});

test("only the author or owner deletes a post; the owner pins", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const a = await post(t, maria, "Older post");
  const b = await post(t, maria, "Newer post");
  assert.equal((await t.call("post-delete", { method: "POST", cookie: jo, body: { id: b.id } })).status, 403);
  assert.equal((await t.call("pin", { method: "POST", cookie: maria, body: { id: a.id, pinned: true } })).status, 401);
  await t.call("pin", { method: "POST", auth: "owner-secret", body: { id: a.id, pinned: true } });
  assert.equal((await t.json("feed", { cookie: jo })).items[0].text, "Older post");
  // The admin page reads the same feed with the owner password.
  assert.equal((await t.json("feed", { auth: "owner-secret" })).items[0].pinned, true);
  await t.call("post-delete", { method: "POST", auth: "owner-secret", body: { id: a.id } });
  assert.deepEqual((await t.json("feed", { cookie: jo })).items.map((p) => p.text), ["Newer post"]);
});

test("reports reach the owner queue once per member and can be dismissed", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { id } = await post(t, maria, "Buy followers cheap");
  await t.call("report", { method: "POST", cookie: jo, body: { kind: "post", id, reason: "Spam" } });
  await t.call("report", { method: "POST", cookie: jo, body: { kind: "post", id, reason: "Spam again" } });
  assert.equal((await t.call("reports", { cookie: jo })).status, 401);
  const { items } = await t.json("reports", { auth: "owner-secret" });
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 1);
  assert.equal(items[0].text, "Buy followers cheap");
  await t.call("report-dismiss", { method: "POST", auth: "owner-secret", body: { kind: "post", id } });
  assert.deepEqual((await t.json("reports", { auth: "owner-secret" })).items, []);
});

test("a post can carry a poll: one vote per member, counts only, tap again to take it back", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const make1 = (body) => t.call("post", { method: "POST", cookie: maria, body });
  assert.equal((await make1({ text: "Pick one", poll: ["Only"] })).status, 400);
  assert.equal((await make1({ text: "Pick one", poll: ["a", "b", "c", "d", "e"] })).status, 400);
  const { id } = await (await make1({ text: "Next meetup?", poll: ["Friday", "Saturday", ""] })).json();
  const vote = (cookie, option) => t.json("vote", { method: "POST", cookie, body: { id, option } });
  assert.equal((await t.call("vote", { method: "POST", cookie: jo, body: { id, option: 2 } })).status, 400);
  assert.deepEqual(await vote(jo, 1), { mine: 1 });
  assert.deepEqual(await vote(maria, 1), { mine: 1 });
  assert.deepEqual(await vote(maria, 0), { mine: 0 });
  const [p] = (await t.json("feed", { cookie: jo })).items;
  assert.deepEqual(p.poll, { options: [{ text: "Friday", votes: 1 }, { text: "Saturday", votes: 1 }], mine: 1 });
  assert.deepEqual(await vote(jo, 1), { mine: null });
  assert.equal(JSON.stringify(p).includes("example.invalid"), false);
});
