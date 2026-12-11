import test from "node:test";
import assert from "node:assert/strict";
import { createBookingActions, sendReminders } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const make = () => setup([
  (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
  createCoursesActions, createWorkspaceActions,
]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = { name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall", orgType: "church", city: "Dubai", size: 25, format: "in-person" };

async function requestWith(t, extra = {}) {
  await post(t, "workshop-request", { ...REQUEST, ...extra });
  return (await t.json("workshop-requests", owner)).items[0];
}

test("open dates, a proposal the host accepts, and a booking with referral credit", async () => {
  const t = make();
  const maria = await signIn(t);
  const { code } = (await t.json("profile", { cookie: maria })).profile;
  assert.equal((await post(t, "wdates-save", { dates: [{ date: "2027-03-06", slot: "morning" }] })).status, 401);
  await post(t, "wdates-save", { dates: [{ date: "2027-03-06", slot: "morning" }, { date: "2027-03-13", slot: "full day" }] }, owner);
  const { dates } = await t.json("workshops-page");
  assert.equal(dates.length, 2);

  const r = await requestWith(t, { dateId: dates[0].id, ref: code });
  assert.equal(r.dateId, dates[0].id);
  assert.equal(r.ref, code);
  assert.equal((await t.call("booking", { query: "&t=nope" })).status, 404);

  await post(t, "proposal-save", { id: r.id, format: "Half day", length: "3 hours", size: "25", price: "Free", includes: "Slides and worksheets" }, owner);
  let view = await t.json("booking", { query: `&t=${r.token}` });
  assert.deepEqual([view.org, view.proposal.price, view.proposal.acceptedAt ?? null], ["Grace Hall", "Free", null]);
  assert.equal(view.email, undefined, "the host page shows no contact details");
  await post(t, "proposal-accept", { t: r.token });
  assert.equal(typeof (await t.json("booking", { query: `&t=${r.token}` })).proposal.acceptedAt, "number");
  assert.equal(t.mail.at(-1).to, OWNER);
  assert.match(t.mail.at(-1).subject, /accepted/i);

  const when = Date.UTC(2027, 2, 6, 6);
  const booked = await (await post(t, "workshop-book", { id: r.id, title: "AI for admins", when, place: "Main hall", prep: "A screen and Wi-Fi" }, owner)).json();
  assert.match(booked.url, /\/workshops\/booking\?t=/);
  assert.equal(t.mail.at(-1).to, "ruth@example.invalid");
  assert.match(t.mail.at(-1).html, /Main hall/);
  view = await t.json("booking", { query: `&t=${r.token}` });
  assert.deepEqual([view.status, view.booking.place], ["booked", "Main hall"]);
  assert.match(view.attendUrl, /\/workshops\/attend\/[a-f0-9]+\?k=[a-f0-9]+/);
  assert.deepEqual((await t.json("workshops-page")).dates.map((d) => d.date), ["2027-03-13"], "a booked date leaves the list");

  // Referral credit, once.
  assert.equal(t.store.kv.get("community:v1:pts").get("va@example.invalid"), 50);
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when, place: "Main hall", prep: "" }, owner);
  assert.equal(t.store.kv.get("community:v1:pts").get("va@example.invalid"), 50);
  const bell = await t.json("notifications", { cookie: maria });
  assert.equal(bell.items.some((n) => /Grace Hall booked a workshop/.test(n.text)), true);
});

test("attendees sign in at the door, see materials, give feedback once, and get certificates", async () => {
  const t = make();
  const r = await requestWith(t);
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when: Date.UTC(2026, 0, 1), place: "Hall", prep: "" }, owner);
  const { attendUrl } = await t.json("booking", { query: `&t=${r.token}` });
  const [, id, k] = /attend\/([a-f0-9]+)\?k=([a-f0-9]+)/.exec(attendUrl);
  await post(t, "workshop-materials-save", { id, materials: [{ label: "Slides", url: "https://example.invalid/slides" }, { label: "Bad", url: "javascript:alert(1)" }] }, owner);

  assert.equal((await t.call("attend", { query: `&id=${id}&k=00000000` })).status, 404);
  const outside = await t.json("attend", { query: `&id=${id}&k=${k}` });
  assert.deepEqual([outside.title, outside.signedIn, outside.materials], ["AI for admins", false, []]);

  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  assert.equal((await post(t, "attend", { id, k }, { cookie: sam })).status, 200);
  const inside = await t.json("attend", { cookie: sam, query: `&id=${id}&k=${k}` });
  assert.deepEqual([inside.present, inside.materials.map((m) => m.label)], [true, ["Slides"]]);

  const fb = { id, k, rating: 4, useful: "The prompts", improve: "More time" };
  assert.equal((await post(t, "workshop-feedback", fb, { cookie: sam })).status, 200);
  assert.equal((await post(t, "workshop-feedback", fb, { cookie: sam })).status, 409);
  const stranger = await signIn(t, "x@example.invalid", "Stranger");
  assert.equal((await post(t, "workshop-feedback", fb, { cookie: stranger })).status, 403);

  const detail = await t.json("workshop-detail", { ...owner, query: `&id=${id}` });
  assert.deepEqual(detail.attendees.map((a) => a.name), ["Sam Lee"]);
  assert.deepEqual([detail.feedback.count, detail.feedback.average], [1, 4]);

  assert.equal((await (await post(t, "workshop-certs", { id }, owner)).json()).issued, 1);
  assert.equal((await (await post(t, "workshop-certs", { id }, owner)).json()).issued, 0, "only once each");
  const bell = await t.json("notifications", { cookie: sam });
  const cert = bell.items.find((n) => /certificate/i.test(n.text)).href.split("/").pop();
  assert.equal((await t.json("certificate", { query: `&id=${cert}` })).course, "AI for admins");
});

test("sign-in from the door page returns to it", async () => {
  const t = make();
  const next = "/workshops/attend/0000000a?k=0000000b0000000c";
  await post(t, "signin", { email: "jo@example.invalid", name: "Jo", next });
  const link = /href="([^"]+)"/.exec(t.mail.at(-1).html)[1].replace(/&#38;/g, "&");
  const res = await t.call("verify", { query: `&t=${new URL(link).searchParams.get("t")}` });
  assert.equal(res.headers.get("location"), next);
});

test("host reminders go out 3 days and 1 day before, each once", async () => {
  const t = make();
  const r = await requestWith(t);
  const DAY = 86_400_000;
  const when = 1_900_000_000_000;
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when, place: "Hall", prep: "" }, owner);
  let clock = when - 4 * DAY;
  const deps = { redis: t.store.redis, send: async (to, subject) => { t.mail.push({ to, subject }); return true; }, now: () => clock };
  const before = t.mail.length;
  assert.equal(await sendReminders(deps, "https://x.invalid"), 0, "too early");
  clock = when - 2.5 * DAY;
  assert.equal(await sendReminders(deps, "https://x.invalid"), 1);
  assert.match(t.mail.at(-1).subject, /in 3 days/);
  assert.equal(await sendReminders(deps, "https://x.invalid"), 0, "only once");
  clock = when - 0.5 * DAY;
  assert.equal(await sendReminders(deps, "https://x.invalid"), 1);
  assert.match(t.mail.at(-1).subject, /tomorrow/);
  clock = when + DAY;
  assert.equal(await sendReminders(deps, "https://x.invalid"), 0, "none after the day");
  assert.equal(t.mail.length - before, 2);
});
