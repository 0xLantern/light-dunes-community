import test from "node:test";
import assert from "node:assert/strict";
import { createOutreachActions, sendFollowUps } from "../api/_outreach.ts";
import { createBookingActions } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const make = () => setup([
  createOutreachActions, (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
  createCoursesActions, createWorkspaceActions,
]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const course = (slug) => ({ slug, title: `Course ${slug}`, summary: "A short course.", audience: "churches", level: "beginner", minutes: 10, published: true,
  lessons: [{ id: "only", title: "Only lesson", body: "Hello." }] });
const finish = (t, cookie, slug) => post(t, "lesson-done", { slug, lesson: "only" }, { cookie });
const DAY = 86_400_000;

test("one follow-up email 3 days after finishing a course, once per person, with a working unsubscribe link", async () => {
  const t = make();
  await post(t, "course-save", course("one"), owner);
  await post(t, "course-save", course("two"), owner);
  const maria = await signIn(t);
  await finish(t, maria, "one");
  await finish(t, maria, "two");

  let clock = 1_800_000_000_000 + DAY;
  const deps = { redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock, random: () => "ab".repeat(16) };
  assert.equal(await sendFollowUps(deps, "https://x.invalid"), 0, "not due yet");
  clock += 4 * DAY;
  assert.equal(await sendFollowUps(deps, "https://x.invalid"), 1, "two courses finished, one email");
  const mail = t.mail.at(-1);
  assert.equal(mail.to, "va@example.invalid");
  assert.match(mail.subject, /Course one/);
  assert.equal(await sendFollowUps(deps, "https://x.invalid"), 0);

  const link = /href="([^"]+action=unsubscribe[^"]+)"/.exec(mail.html)[1].replace(/&#38;/g, "&");
  const t2 = new URL(link).searchParams.get("t");
  assert.equal((await t.call("unsubscribe", { query: "&t=00000000000000000000" })).status, 404);
  const res = await t.call("unsubscribe", { query: `&t=${t2}` });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /unsubscribed/);

  const tick = await t.json("workshop-tick");
  assert.deepEqual(tick, { followups: 0, reminders: 0, lessonNudges: 0, waitlist: 0, after: 0, nudges: 0, invoiceReminders: 0, sessionReminders: 0, teamNudges: 0, report: false, slowReplies: 0 });
});

test("audience intros, the badge, the per-course funnel, and CSV exports", async () => {
  const t = make();
  assert.equal((await post(t, "audiences-save", { churches: "x" })).status, 401);
  await post(t, "audiences-save", { churches: "Short, free lessons for church teams.", teams: "For offices." }, owner);
  const aud = await t.json("audiences");
  assert.deepEqual([aud.churches, aud.nonprofits], ["Short, free lessons for church teams.", ""]);
  const share = await (await t.call("share", { query: "&path=/for/churches" })).text();
  assert.match(share, /Short, free lessons for church teams/);

  const badge = await t.call("badge");
  assert.match(badge.headers.get("content-type"), /image\/svg\+xml/);
  assert.match(await badge.text(), /^<svg/);

  await post(t, "course-save", course("one"), owner);
  await t.call("course", { query: "&slug=one" });
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  await finish(t, sam, "one");
  await post(t, "workshop-request", { name: "Ruth Ade", email: "ruth@example.invalid", org: "=Grace Hall", orgType: "church", city: "Dubai", size: 25, format: "in-person", course: "one" });
  const [r] = (await t.json("workshop-requests", owner)).items;
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when: Date.UTC(2026, 0, 1), place: "Hall", prep: "" }, owner);
  const { attendUrl } = await t.json("booking", { query: `&t=${r.token}` });
  const [, id, k] = /attend\/([a-f0-9]+)\?k=([a-f0-9]+)/.exec(attendUrl);
  await post(t, "attend", { id, k }, { cookie: sam });

  const [stats] = (await t.json("course-stats", owner)).items;
  assert.deepEqual([stats.views, stats.started, stats.finished, stats.requests, stats.booked], [1, 1, 1, 1, 1]);

  assert.equal((await t.call("export", { query: "&what=requests" })).status, 401);
  const reqs = await (await t.call("export", { ...owner, query: "&what=requests" })).text();
  assert.match(reqs, /^"Received","Organisation"/);
  assert.match(reqs, /"'=Grace Hall"/, "formulas are neutralised");
  assert.match(await (await t.call("export", { ...owner, query: "&what=attendees" })).text(), /"AI for admins","2026-01-01","'=Grace Hall","Sam Lee","sam@example.invalid"/);
  assert.match(await (await t.call("export", { ...owner, query: "&what=completions" })).text(), /"Course one","Sam Lee","sam@example.invalid"/);
  assert.equal((await t.call("export", { ...owner, query: "&what=nope" })).status, 400);
});
