import test from "node:test";
import assert from "node:assert/strict";
import { createSessionActions, sessionTick } from "../api/_sessions.ts";
import { setup } from "./community-test-kit.mjs";

const make = () => setup([createSessionActions]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const WHEN = 1_900_000_000_000;

test("public sessions: published and upcoming only, the online link stays private, seats run out", async () => {
  const t = make();
  assert.equal((await post(t, "psession-save", { title: "x", when: WHEN })).status, 401);
  assert.equal((await post(t, "psession-save", { title: "Open evening", when: WHEN, link: "http://x" }, owner)).status, 400);
  const s = await (await post(t, "psession-save", { title: "Open evening", when: WHEN, place: "Online", link: "https://meet.example.invalid/x", seats: 1, published: true }, owner)).json();
  await post(t, "psession-save", { title: "Draft", when: WHEN, published: false }, owner);
  const [pub, ...rest] = (await t.json("psessions")).items;
  assert.equal(rest.length, 0, "drafts are hidden");
  assert.deepEqual([pub.title, pub.seatsLeft, pub.online, pub.link], ["Open evening", 1, true, undefined]);

  assert.equal((await post(t, "psession-rsvp", { id: s.id, name: "Jo", email: "bad" })).status, 400);
  assert.equal((await post(t, "psession-rsvp", { id: s.id, name: "Jo Reyes", email: "jo@example.invalid" })).status, 200);
  assert.match(t.mail.at(-1).html, /meet\.example\.invalid/, "the link comes by email");
  assert.equal((await (await post(t, "psession-rsvp", { id: s.id, name: "Jo Reyes", email: "jo@example.invalid" })).json()).already, true);
  assert.equal((await post(t, "psession-rsvp", { id: s.id, name: "Sam", email: "sam@example.invalid" })).status, 409, "full");
  assert.equal((await t.json("psessions")).items[0].seatsLeft, 0);
  assert.deepEqual((await t.json("psession-rsvps", { ...owner, query: `&id=${s.id}` })).items.map((x) => x.name), ["Jo Reyes"]);

  await post(t, "psession-delete", { id: s.id }, owner);
  assert.deepEqual((await t.json("psessions")).items, []);
});

test("a full session: waitlist, a cancel link that needs a click, the seat passes on, one reminder a day before", async () => {
  const t = make();
  const s = await (await post(t, "psession-save", { title: "Open evening", when: WHEN, place: "Online", link: "https://meet.example.invalid/x", seats: 1, published: true }, owner)).json();
  await post(t, "psession-rsvp", { id: s.id, name: "Jo Reyes", email: "jo@example.invalid" });
  const token = /cancel=([a-f0-9]+)/.exec(t.mail.at(-1).html)[1];
  assert.equal((await post(t, "psession-rsvp", { id: s.id, name: "Sam Lee", email: "sam@example.invalid" })).status, 409);
  assert.equal((await (await post(t, "psession-rsvp", { id: s.id, name: "Sam Lee", email: "sam@example.invalid", waitlist: true })).json()).waitlisted, true);

  const info = await t.json("psession-cancel", { query: `&t=${token}` });
  assert.equal(info.title, "Open evening", "opening the link only shows what it cancels");
  assert.deepEqual((await t.json("psession-rsvps", { ...owner, query: `&id=${s.id}` })).items.map((x) => x.name), ["Jo Reyes"]);
  assert.equal((await post(t, "psession-cancel", { t: token })).status, 200);
  assert.equal(t.mail.at(-1).to, "sam@example.invalid", "the first person waiting gets the seat");
  assert.match(t.mail.at(-1).html, /meet\.example\.invalid/);
  assert.deepEqual((await t.json("psession-rsvps", { ...owner, query: `&id=${s.id}` })).items.map((x) => x.name), ["Sam Lee"]);
  assert.equal((await post(t, "psession-cancel", { t: token })).status, 404, "a cancel link works once");

  const sent = t.mail.length;
  let clock = WHEN - 30 * 3600_000;
  const deps = { redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock };
  assert.equal(await sessionTick(deps, "https://x.invalid"), 0, "not yet");
  clock = WHEN - 20 * 3600_000;
  assert.equal(await sessionTick(deps, "https://x.invalid"), 1);
  assert.equal(t.mail.at(-1).to, "sam@example.invalid");
  assert.match(t.mail.at(-1).html, /meet\.example\.invalid/);
  assert.equal(await sessionTick(deps, "https://x.invalid"), 0, "once");
  assert.equal(t.mail.length, sent + 1);
});

test("door check-in, certificates once, feedback after the session, weekly repeats", async () => {
  const t = make();
  const made = await (await post(t, "psession-save", { title: "Spreadsheets", when: WHEN, seats: 5, published: true, repeat: 3 }, owner)).json();
  assert.equal(made.made, 3);
  const all = (await t.json("psessions", owner)).items;
  assert.deepEqual(all.map((s) => s.when - WHEN), [0, 7 * 86_400_000, 14 * 86_400_000], "one week apart");
  const s = all[0];
  assert.match(s.door, /^[0-9a-f]{16}$/);

  await post(t, "psession-rsvp", { id: s.id, name: "Jo Reyes", email: "jo@example.invalid" });
  await post(t, "psession-rsvp", { id: s.id, name: "Sam Lee", email: "sam@example.invalid" });
  assert.equal((await t.call("psession-door", { query: `&id=${s.id}&k=wrong` })).status, 404);
  assert.equal((await t.json("psession-door", { query: `&id=${s.id}&k=${s.door}` })).title, "Spreadsheets");
  assert.equal((await post(t, "psession-checkin", { id: s.id, k: s.door, email: "nobody@example.invalid" })).status, 404, "a seat is needed");
  assert.equal((await (await post(t, "psession-checkin", { id: s.id, k: s.door, email: "JO@example.invalid" })).json()).name, "Jo Reyes");

  assert.equal((await post(t, "psession-certs", { id: s.id })).status, 401);
  assert.equal((await (await post(t, "psession-certs", { id: s.id }, owner)).json()).issued, 1);
  assert.equal(t.mail.at(-1).to, "jo@example.invalid");
  const certId = /certificate\/([0-9a-f]+)/.exec(t.mail.at(-1).html)[1];
  assert.equal(JSON.parse(await t.store.redis([["GET", `community:v1:cert:${certId}`]]).then((r) => r[0])).kind, "session");
  assert.equal((await (await post(t, "psession-certs", { id: s.id }, owner)).json()).issued, 0, "once each");

  let clock = WHEN + 3600_000;
  const deps = { redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock };
  assert.equal(await sessionTick(deps, "https://x.invalid"), 0, "not until 2 hours after");
  clock = WHEN + 3 * 3600_000;
  assert.equal(await sessionTick(deps, "https://x.invalid"), 1, "only the person who checked in");
  assert.equal(t.mail.at(-1).to, "jo@example.invalid");
  assert.equal(await sessionTick(deps, "https://x.invalid"), 0, "once");
  const fb = /feedback=([0-9a-f]+)/.exec(t.mail.at(-1).html)[1];
  assert.equal((await t.json("psession-feedback", { query: `&t=${fb}` })).title, "Spreadsheets");
  assert.equal((await post(t, "psession-feedback", { t: fb })).status, 400, "a rating is needed");
  assert.equal((await post(t, "psession-feedback", { t: fb, rating: 4, comment: "Clear and useful" })).status, 200);
  assert.equal((await post(t, "psession-feedback", { t: fb, rating: 5 })).status, 404, "one answer per link");
  const view = await t.json("psession-rsvps", { ...owner, query: `&id=${s.id}` });
  assert.deepEqual(view.present, ["jo@example.invalid"]);
  assert.deepEqual(view.feedback, { count: 1, average: 4, comments: ["Clear and useful"] });
});

test("the waitlist tells you your place and lets you leave", async () => {
  const t = make();
  const s = await (await post(t, "psession-save", { title: "Open evening", when: WHEN, seats: 1, published: true }, owner)).json();
  await post(t, "psession-rsvp", { id: s.id, name: "Jo Reyes", email: "jo@example.invalid" });
  assert.equal((await (await post(t, "psession-rsvp", { id: s.id, name: "Sam Lee", email: "sam@example.invalid", waitlist: true })).json()).place, 1);
  const r = await (await post(t, "psession-rsvp", { id: s.id, name: "Dina K", email: "dina@example.invalid", waitlist: true })).json();
  assert.equal(r.place, 2);
  assert.match(t.mail.at(-1).html, /number 2 on the waitlist/);
  const leave = /leave=([0-9a-f]+)/.exec(t.mail.at(-1).html)[1];
  assert.equal((await (await post(t, "psession-rsvp", { id: s.id, name: "Dina K", email: "dina@example.invalid", waitlist: true })).json()).place, 2, "joining twice keeps the place");
  assert.equal((await t.json("psession-leave", { query: `&t=${leave}` })).place, 2);
  assert.equal((await post(t, "psession-leave", { t: leave })).status, 200);
  assert.deepEqual((await t.json("psession-rsvps", { ...owner, query: `&id=${s.id}` })).waiting.map((x) => x.name), ["Sam Lee"]);
  assert.equal((await t.call("psession-leave", { query: `&t=${leave}` })).status, 404);
});
