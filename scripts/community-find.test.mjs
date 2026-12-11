import test from "node:test";
import assert from "node:assert/strict";
import { createSavedActions } from "../api/_saved.ts";
import { createSearchActions } from "../api/_search.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { createResourceActions } from "../api/_resources.ts";
import { createPrayerActions } from "../api/_prayer.ts";
import { createFeedActions } from "../api/_feed.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createSavedActions, createSearchActions, createWorkspaceActions, createResourceActions, createPrayerActions, createFeedActions]);
const as = (t, cookie, action, body) => t.call(action, { method: "POST", cookie, body });

test("saved items toggle, list newest first, and only link inside the workspace", async () => {
  const t = make();
  const maria = await signIn(t);
  assert.equal((await t.call("saved")).status, 401);
  assert.equal((await as(t, maria, "save-toggle", { kind: "prayer", id: "x", title: "x", href: "/workspace" })).status, 400);
  assert.equal((await as(t, maria, "save-toggle", { kind: "resource", id: "r1", title: "Kit", href: "https://evil.example" })).status, 400);
  assert.deepEqual(await (await as(t, maria, "save-toggle", { kind: "resource", id: "r1", title: "Kit", href: "/workspace/resources" })).json(), { saved: true });
  await as(t, maria, "save-toggle", { kind: "project", id: "p1", title: "Sojourn", href: "/workspace/projects/p1" });
  assert.deepEqual((await t.json("saved", { cookie: maria })).items.map((s) => s.title), ["Sojourn", "Kit"]);
  assert.deepEqual(await (await as(t, maria, "save-toggle", { kind: "resource", id: "r1" })).json(), { saved: false });
  assert.deepEqual((await t.json("saved", { cookie: maria })).items.map((s) => s.title), ["Sojourn"]);
});

test("search finds members, resources and posts, but never prayer requests", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await as(t, jo, "profile", { name: "Jo Reyes", headline: "Flutter developer", tags: ["Flutter"] });
  await as(t, maria, "resource-add", { title: "Flutter state guide", url: "https://example.invalid/f", kind: "guide" });
  await as(t, maria, "post", { text: "Anyone doing Flutter on Friday?" });
  await as(t, maria, "prayer-add", { text: "Flutter exam nerves" });
  assert.equal((await t.call("search", { cookie: maria, query: "&q=f" })).status, 400);
  const { groups } = await t.json("search", { cookie: maria, query: "&q=flutter" });
  assert.deepEqual(groups.map((g) => [g.kind, g.items.map((i) => i.title)]), [
    ["member", ["Jo Reyes"]], ["resource", ["Flutter state guide"]], ["post", ["Anyone doing Flutter on Friday?"]],
  ]);
  assert.equal(JSON.stringify(groups).includes("exam"), false);
  assert.equal(JSON.stringify(groups).includes("example.invalid"), false);
});
