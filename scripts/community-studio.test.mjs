import test from "node:test";
import assert from "node:assert/strict";
import { createStudioActions } from "../api/_studio.ts";
import { createOpsActions } from "../api/_ops.ts";
import { createHostingActions } from "../api/_hosting.ts";
import { createBookingActions } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createSessionActions } from "../api/_sessions.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { createTeamActions } from "../api/_teams.ts";
import { setup, signIn } from "./community-test-kit.mjs";

// Batch 6 (docs/superpowers/specs/2026-12-06-workshops-6-design.md).
const OWNER = "owner@example.invalid";
const make = () => setup([
  createStudioActions, createOpsActions, createHostingActions, createSessionActions, createCoursesActions, createTeamActions,
  (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = { name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall, Dubai", orgType: "church", city: "Dubai", size: 25, format: "in-person" };
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const FUTURE = 1_900_000_000_000;
const PAST = NOW - 12 * DAY; // early January 2027

async function booked(t, when = FUTURE, extra = {}) {
  await post(t, "workshop-request", REQUEST);
  const [r] = (await t.json("workshop-requests", owner)).items;
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when, place: "Hall", prep: "", ...extra }, owner);
  const req = (await t.json("workshop-requests", owner)).items[0];
  const view = await t.json("booking", { query: `&t=${req.token}` });
  return { ...req, k: view.attendUrl ? new URL(view.attendUrl).searchParams.get("k") : "" };
}

test("an invoice can carry a pay link; the host sees the invoice with a name/UAE/email sender", async () => {
  const t = make();
  const r = await booked(t);
  await post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid", currency: "AED" }, owner);
  assert.equal((await post(t, "workshop-invoice", { id: r.id, items: [{ label: "Half day", amount: 1500 }], payUrl: "http://pay.example.invalid" }, owner)).status, 400);
  await post(t, "workshop-invoice", { id: r.id, due: "2027-02-01", items: [{ label: "Half day", amount: 1500 }], payUrl: "https://pay.example.invalid/1" }, owner);
  await post(t, "invoice-email", { id: r.id }, owner);
  assert.match(t.mail.at(-1).html, /href="https:\/\/pay\.example\.invalid\/1"[^>]*>Pay now/);
  // Saving the invoice again keeps it marked sent.
  const again = await (await post(t, "workshop-invoice", { id: r.id, due: "2027-02-01", items: [{ label: "Half day", amount: 1500 }], payUrl: "https://pay.example.invalid/1" }, owner)).json();
  assert.equal(again.invoice.status, "sent");
  const view = await t.json("booking", { query: `&t=${r.token}` });
  assert.equal(view.invoice.payUrl, "https://pay.example.invalid/1");
  assert.deepEqual(view.sender, { name: "Light Dunes", country: "United Arab Emirates", email: "billing@example.invalid" });
});

test("blackout days hide open dates from the workshops page and the reschedule list", async () => {
  const t = make();
  await post(t, "wdates-save", { dates: [{ date: "2027-03-06", slot: "morning" }, { date: "2027-03-13", slot: "morning" }] }, owner);
  assert.equal((await post(t, "blackout-save", { days: ["2027-03-06"] })).status, 401);
  assert.deepEqual((await (await post(t, "blackout-save", { days: ["2027-03-06", "nope", "2027-03-06"] }, owner)).json()).days, ["2027-03-06"]);
  assert.deepEqual((await t.json("workshops-page")).dates.map((d) => d.date), ["2027-03-13"]);
  const r = await booked(t);
  assert.deepEqual((await t.json("booking", { query: `&t=${r.token}` })).openDates.map((d) => d.date), ["2027-03-13"]);
  assert.deepEqual((await t.json("blackout", owner)).days, ["2027-03-06"]);
});

test("feedback confidence sets against the pre-survey; impact summary goes once a year; the trainer page adds it up", async () => {
  const t = make();
  const r = await booked(t, PAST);
  const ruth = await signIn(t, "maria@example.invalid", "Maria Santos");
  await post(t, "attend", { id: r.id, k: r.k }, { cookie: ruth });
  await post(t, "workshop-presurvey", { id: r.id, k: r.k, level: 2, hope: "" }, { cookie: ruth });
  await post(t, "workshop-feedback", { id: r.id, k: r.k, rating: 5, level: 4 }, { cookie: ruth });
  const detail = await t.json("workshop-detail", { ...owner, query: `&id=${r.id}` });
  assert.deepEqual([detail.before, detail.after], [2, 4]);
  assert.deepEqual((await t.json("booking", { query: `&t=${r.token}` })).progress, { before: 2, after: 4, answers: 1 });

  const { hosts } = await t.json("impact", { ...owner, query: "&year=2027" });
  assert.deepEqual(hosts.map((h) => [h.org, h.workshops, h.people, h.rating, h.sent]), [["Grace Hall, Dubai", 1, 1, 5, false]]);
  assert.equal((await post(t, "impact-send", { year: 2027, email: "ruth@example.invalid" }, owner)).status, 200);
  assert.match(t.mail.at(-1).subject, /Grace Hall, Dubai's 2027 with Light Dunes/);
  assert.equal((await post(t, "impact-send", { year: 2027, email: "ruth@example.invalid" }, owner)).status, 409);

  await post(t, "trainer-save", { name: "Xerxes", bio: "Trainer for teams." }, owner);
  const page = await t.json("trainer");
  assert.deepEqual([page.name, page.workshops, page.people, page.rating], ["Xerxes", 1, 1, 5]);
});

test("a multi-day workshop gives certificates only to people there every day; the feed lists each day; revoking shows on the page", async () => {
  const t = make();
  const r = await booked(t, NOW + 3600_000, { days: [NOW + 3 * DAY] });
  const ruth = await signIn(t, "maria@example.invalid", "Maria Santos");
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  await post(t, "attend", { id: r.id, k: r.k }, { cookie: ruth });
  await post(t, "attend", { id: r.id, k: r.k }, { cookie: sam });
  t.store.kv.set(`community:v1:wattendd:${r.id}:1`, new Set(["maria@example.invalid"])); // day 2 is days away on the test clock
  assert.deepEqual((await t.json("workshop-detail", { ...owner, query: `&id=${r.id}` })).perDay, [2, 1]);
  assert.equal((await (await post(t, "workshop-certs", { id: r.id }, owner)).json()).issued, 1);

  const { url } = await t.json("cal-feed-link", owner);
  const ics = await (await t.call("cal-feed", { query: `&k=${new URL(url).searchParams.get("k")}` })).text();
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);

  const certId = t.store.kv.get(`community:v1:wcertid:${r.id}:maria@example.invalid`);
  const revoked = await (await post(t, "cert-revoke", { id: `https://example.invalid/certificate/${certId}` }, owner)).json();
  assert.equal(revoked.name, "Maria Santos");
  assert.ok((await t.json("certificate", { query: `&id=${certId}` })).revoked);
  await post(t, "cert-revoke", { id: certId, undo: true }, owner);
  assert.equal((await t.json("certificate", { query: `&id=${certId}` })).revoked, undefined);
});

test("no-shows: the report, and a freed seat passes over repeat no-shows; the recording goes to people who came", async () => {
  const t = make();
  const ids = [];
  for (const title of ["One", "Two"]) ids.push((await (await post(t, "psession-save", { title, when: FUTURE, seats: 10, published: true }, owner)).json()).id);
  for (const id of ids) {
    for (const [name, email] of [["Amy", "amy@example.invalid"], ["Ben", "ben@example.invalid"], ["Cal", "cal@example.invalid"]]) await post(t, "psession-rsvp", { id, name, email });
    const door = (await t.json("psessions", owner)).items.find((s) => s.id === id).door;
    await post(t, "psession-checkin", { id, k: door, email: "cal@example.invalid" });
    await post(t, "psession-save", { id, title: "Past", when: PAST, seats: 10, published: true }, owner);
  }
  const report = await t.json("noshow-report", owner);
  assert.deepEqual(report.sessions.map((s) => [s.seats, s.present, s.rate]), [[3, 1, 33], [3, 1, 33]]);
  assert.deepEqual(report.repeat.map((x) => [x.email, x.missed]), [["amy@example.invalid", 2], ["ben@example.invalid", 2]]);

  // Owner's own waitlist wording, escaped, with {name} and {title}.
  await post(t, "mail-texts-save", { texts: { waitlist: "Hold tight, {name}. <b>{title}</b> fills fast." } }, owner);
  const full = (await (await post(t, "psession-save", { title: "Full", when: FUTURE, seats: 1, published: true }, owner)).json()).id;
  await post(t, "psession-rsvp", { id: full, name: "Dee", email: "dee@example.invalid" });
  const cancel = /cancel=([a-f0-9]+)/.exec(t.mail.at(-1).html)[1];
  await post(t, "psession-rsvp", { id: full, name: "Amy", email: "amy@example.invalid", waitlist: true });
  assert.match(t.mail.at(-1).html, /Hold tight, Amy\. &#60;b&#62;<strong>Full<\/strong>&#60;\/b&#62; fills fast\./);
  await post(t, "psession-rsvp", { id: full, name: "Eve", email: "eve@example.invalid", waitlist: true });
  await post(t, "psession-cancel", { t: cancel });
  assert.equal(t.mail.at(-1).to, "eve@example.invalid", "the seat skips Amy, who missed two sessions");
  const rsvps = await t.json("psession-rsvps", { ...owner, query: `&id=${full}` });
  assert.deepEqual(rsvps.waiting.map((w) => w.email), ["amy@example.invalid"]);

  assert.equal((await post(t, "psession-recording", { id: ids[0], url: "http://x.invalid" }, owner)).status, 400);
  assert.deepEqual(await (await post(t, "psession-recording", { id: ids[0], url: "https://video.example.invalid/1" }, owner)).json(), { sent: 1 });
  assert.equal(t.mail.at(-1).to, "cal@example.invalid");
  assert.equal((await post(t, "psession-recording", { id: ids[0], url: "https://video.example.invalid/1" }, owner)).status, 409);
});

test("team leaders download progress; admin search finds things; the certificate carries the Arabic title", async () => {
  const t = make();
  await post(t, "course-save", { slug: "ai-basics", title: "AI basics", titleAr: "أساسيات الذكاء الاصطناعي", published: true, lessons: [{ id: "a", title: "Prompts", body: "x" }, { id: "b", title: "Two", body: "y" }] }, owner);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  const { id, code } = await (await post(t, "team-create", { slug: "ai-basics", name: "Grace team" }, { cookie: maria })).json();
  await post(t, "team-join", { code }, { cookie: sam });
  await post(t, "lesson-done", { slug: "ai-basics", lesson: "a" }, { cookie: sam });
  assert.equal((await t.call("team-csv", { cookie: sam, query: `&id=${id}` })).status, 404);
  const csv = await (await t.call("team-csv", { cookie: maria, query: `&id=${id}` })).text();
  assert.equal(csv, "Name,Lessons done,Lessons,Finished\r\nMaria Santos,0,2,no\r\nSam Lee,1,2,no\r\n");

  const r = await booked(t);
  await post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid", currency: "AED" }, owner);
  const inv = (await (await post(t, "workshop-invoice", { id: r.id, items: [{ label: "Day", amount: 1 }] }, owner)).json()).invoice;
  const s = (await (await post(t, "psession-save", { title: "Open evening", when: FUTURE, seats: 5, published: true }, owner)).json()).id;
  await post(t, "psession-rsvp", { id: s, name: "Lena Park", email: "lena@example.invalid" });
  assert.equal((await t.call("admin-search", { query: "&q=grace" })).status, 401);
  assert.deepEqual((await t.json("admin-search", { ...owner, query: "&q=grace" })).requests.map((x) => x.org), ["Grace Hall, Dubai"]);
  assert.equal((await t.json("admin-search", { ...owner, query: `&q=${inv.number}` })).requests.length, 1);
  const found = await t.json("admin-search", { ...owner, query: "&q=lena" });
  assert.deepEqual(found.people.map((p) => [p.name, p.title]), [["Lena Park", "Open evening"]]);
  assert.deepEqual((await t.json("admin-search", { ...owner, query: "&q=open%20ev" })).sessions.map((x) => x.title), ["Open evening"]);

  // The Arabic certificate gets the course's Arabic title.
  await post(t, "lesson-done", { slug: "ai-basics", lesson: "a" }, { cookie: maria });
  const done = await (await post(t, "lesson-done", { slug: "ai-basics", lesson: "b" }, { cookie: maria })).json();
  assert.equal((await t.json("certificate", { query: `&id=${done.cert}` })).courseAr, "أساسيات الذكاء الاصطناعي");
});
