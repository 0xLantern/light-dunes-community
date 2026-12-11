import test from "node:test";
import assert from "node:assert/strict";
import { createDigestActions } from "../api/_digest.ts";
import { createModerationActions } from "../api/_moderation.ts";
import { createEventActions } from "../api/_events.ts";
import { createResourceActions } from "../api/_resources.ts";
import { createPrayerActions } from "../api/_prayer.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const DAY = 86400_000;
const START = 1_800_000_000_000;
const make = () => setup([
  (ctx) => createDigestActions(ctx),
  (ctx) => createModerationActions(ctx),
  (ctx) => createEventActions({ ...ctx, ownerEmail: OWNER }),
  (ctx) => createResourceActions({ ...ctx, ownerEmail: OWNER }),
  (ctx) => createPrayerActions({ ...ctx, ownerEmail: OWNER }),
]);
const admin = (t, action, body) => t.call(action, body ? { method: "POST", auth: "owner-secret", body } : { auth: "owner-secret" });

test("members opt in and out of the weekly digest", async () => {
  const t = make();
  const maria = await signIn(t);
  assert.equal((await t.call("digest")).status, 401);
  assert.deepEqual(await t.json("digest", { cookie: maria }), { on: false });
  assert.deepEqual(await t.json("digest", { method: "POST", cookie: maria, body: { on: true } }), { on: true });
  assert.deepEqual(await t.json("digest", { cookie: maria }), { on: true });
  assert.deepEqual(await t.json("digest", { method: "POST", cookie: maria, body: { on: false } }), { on: false });
});

test("the owner sends the digest only to members who opted in, with this week's events and resources", async () => {
  const t = make();
  const maria = await signIn(t);
  await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  await t.json("digest", { method: "POST", cookie: maria, body: { on: true } });
  await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Demo day", at: START + 3 * DAY } });
  await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Far off", at: START + 20 * DAY } });
  await t.json("resource-add", { method: "POST", cookie: maria, body: { title: "Starter kit", url: "https://example.invalid/k", kind: "tool" } });
  await t.json("prayer-add", { method: "POST", cookie: maria, body: { text: "Private words" } });

  assert.equal((await t.call("digest-send", { method: "POST", cookie: owner, body: {} })).status, 401);
  const before = t.mail.length;
  assert.deepEqual(await (await admin(t, "digest-send", {})).json(), { sent: 1 });
  const sent = t.mail.slice(before);
  assert.deepEqual(sent.map((m) => [m.to, m.subject]), [["va@example.invalid", "Light Dunes: this week"]]);
  const { html } = sent[0];
  assert.match(html, /Demo day/);
  assert.match(html, /Starter kit/);
  assert.match(html, /1 new prayer request/);
  assert.doesNotMatch(html, /Far off|Private words|example\.invalid\/k|jo@/);

  const { items } = await (await admin(t, "audit")).json();
  assert.equal(items[0].what, "Sent the weekly digest to 1 member");
});
