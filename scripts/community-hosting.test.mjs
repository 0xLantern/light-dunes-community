import test from "node:test";
import assert from "node:assert/strict";
import { createHostingActions, hostingTick } from "../api/_hosting.ts";
import { createBookingActions } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const make = () => setup([
  createHostingActions, (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
  createCoursesActions, createWorkspaceActions,
]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = { name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall", orgType: "church", city: "Dubai", size: 25, format: "in-person" };
const DAY = 86_400_000;
const WHEN = 1_900_000_000_000;

async function booked(t, extra = {}) {
  await post(t, "workshop-request", { ...REQUEST, ...extra });
  const [r] = (await t.json("workshop-requests", owner)).items;
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when: WHEN, place: "Hall", prep: "" }, owner);
  const { attendUrl } = await t.json("booking", { query: `&t=${r.token}` });
  const [, id, k] = /attend\/([a-f0-9]+)\?k=([a-f0-9]+)/.exec(attendUrl);
  return { r, id, k };
}
const tickAt = (t, clock) => hostingTick({ redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock }, "https://x.invalid");

test("the waitlist hears about new dates once, then starts fresh", async () => {
  const t = make();
  assert.equal((await post(t, "waitlist-join", { name: "Jo", email: "bad" })).status, 400);
  await post(t, "waitlist-join", { name: "Jo Reyes", email: "jo@example.invalid", org: "Hope Centre" });
  await post(t, "waitlist-join", { name: "Jo Reyes", email: "jo@example.invalid", org: "Hope Centre" });
  assert.equal((await t.call("waitlist")).status, 401);
  assert.equal((await t.json("waitlist", owner)).items.length, 1, "no duplicates");
  await post(t, "wdates-save", { dates: [{ date: "2030-03-06", slot: "morning" }] }, owner);
  assert.deepEqual(await tickAt(t, Date.UTC(2029, 0, 1)), { waitlist: 1, after: 0, nudges: 0, invoiceReminders: 0 });
  assert.equal(t.mail.at(-1).to, "jo@example.invalid");
  assert.match(t.mail.at(-1).html, /2030-03-06/);
  assert.equal((await t.json("waitlist", owner)).items.length, 0);
  assert.equal((await tickAt(t, Date.UTC(2029, 0, 2))).waitlist, 0, "same dates are not announced twice");
});

test("host prep, pre-survey, walk-ins and the printable roster data", async () => {
  const t = make();
  const { r, id, k } = await booked(t);
  assert.equal((await post(t, "host-prep", { t: "00000000", room: "x" })).status, 404);
  await post(t, "host-prep", { t: r.token, room: "Hall B, 30 chairs", av: "HDMI projector", questions: "1. Safety\n2. Cost\n3. Tools" });
  assert.equal((await t.json("booking", { query: `&t=${r.token}` })).hostPrep.room, "Hall B, 30 chairs");

  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  assert.equal((await post(t, "workshop-presurvey", { id, k: "00000000", level: 2 }, { cookie: sam })).status, 404);
  assert.equal((await post(t, "workshop-presurvey", { id, k, level: 2, hope: "Write faster" }, { cookie: sam })).status, 200);
  assert.equal((await post(t, "workshop-presurvey", { id, k, level: 2 }, { cookie: sam })).status, 409);

  await signIn(t, "dee@example.invalid", "Dee K");
  await post(t, "workshop-walkin", { id: r.id, name: "Dee K", email: "dee@example.invalid" }, owner);
  await post(t, "workshop-walkin", { id: r.id, name: "Visitor One", email: "" }, owner);
  const d = await t.json("workshop-detail", { ...owner, query: `&id=${id}` });
  assert.deepEqual(d.attendees.map((a) => a.name), ["Dee K"], "a member walk-in counts as signed in");
  assert.deepEqual(d.walkins.map((w) => w.name), ["Visitor One"]);
  assert.deepEqual([d.presurvey.count, d.presurvey.level, d.presurvey.hopes], [1, 2, ["Write faster"]]);
});

test("invoices need a sender, keep their number, and show only name, UAE and email", async () => {
  const t = make();
  const { r } = await booked(t);
  assert.equal((await post(t, "workshop-invoice", { id: r.id, items: [{ label: "Half day", amount: 1500 }] }, owner)).status, 400);
  await post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid", currency: "aed" }, owner);
  const one = await (await post(t, "workshop-invoice", { id: r.id, items: [{ label: "Half day", amount: 1500 }, { label: "", amount: 5 }] }, owner)).json();
  assert.deepEqual([one.invoice.number, one.invoice.items.length, one.invoice.currency], [1, 1, "AED"]);
  assert.deepEqual(one.sender, { name: "Light Dunes", country: "UAE", email: "billing@example.invalid" });
  const two = await (await post(t, "workshop-invoice", { id: r.id, items: [{ label: "Half day", amount: 1200 }] }, owner)).json();
  assert.deepEqual([two.invoice.number, two.invoice.items[0].amount], [1, 1200], "editing keeps the number");
});

test("certificates ask the host for a testimonial once; 7-day and 90-day emails go out once", async () => {
  const t = make();
  const { r, id, k } = await booked(t);
  await post(t, "workshop-materials-save", { id, materials: [{ label: "Slides", url: "https://example.invalid/s" }] }, owner);
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  await post(t, "attend", { id, k }, { cookie: sam });
  await post(t, "workshop-certs", { id }, owner);
  assert.equal(t.mail.at(-1).to, "ruth@example.invalid");
  assert.match(t.mail.at(-1).html, /\/workshops\/thanks\?t=/);
  const sent = t.mail.length;
  await post(t, "workshop-certs", { id }, owner);
  assert.equal(t.mail.length, sent, "asked once");

  assert.deepEqual(await tickAt(t, WHEN + DAY), { waitlist: 0, after: 0, nudges: 0, invoiceReminders: 0 });
  assert.deepEqual(await tickAt(t, WHEN + 8 * DAY), { waitlist: 0, after: 1, nudges: 0, invoiceReminders: 0 });
  const mail = t.mail.at(-1);
  assert.equal(mail.to, "sam@example.invalid");
  assert.match(mail.html, /\/certificate\/[a-f0-9]+/);
  assert.match(mail.html, /Slides/);
  assert.deepEqual(await tickAt(t, WHEN + 91 * DAY), { waitlist: 0, after: 0, nudges: 1, invoiceReminders: 0 });
  assert.equal(t.mail.at(-1).to, r.email);
  assert.deepEqual(await tickAt(t, WHEN + 92 * DAY), { waitlist: 0, after: 0, nudges: 0, invoiceReminders: 0 });
});

test("a request made in Arabic gets its booking email in Arabic", async () => {
  const t = make();
  await booked(t, { lang: "ar" });
  assert.match(t.mail.at(-1).subject, /تم حجز ورشتك/);
  assert.match(t.mail.at(-1).html, /dir="rtl"/);
});

test("invoice status: mark it sent, one reminder 3 days after the due date, none once paid", async () => {
  const t = make();
  const { r } = await booked(t);
  assert.equal((await post(t, "invoice-status", { id: r.id, status: "sent" }, owner)).status, 400, "no invoice yet");
  await post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid" }, owner);
  await post(t, "workshop-invoice", { id: r.id, due: "2027-02-01", items: [{ label: "Half day", amount: 1500 }] }, owner);
  assert.equal((await post(t, "invoice-status", { id: r.id, status: "nope" }, owner)).status, 400);
  const sent = await (await post(t, "invoice-status", { id: r.id, status: "sent" }, owner)).json();
  assert.equal(sent.invoice.status, "sent");
  assert.equal((await tickAt(t, Date.UTC(2027, 1, 3))).invoiceReminders, 0, "only 2 days late");
  assert.equal((await tickAt(t, Date.UTC(2027, 1, 5))).invoiceReminders, 1);
  assert.equal(t.mail.at(-1).to, "ruth@example.invalid");
  assert.match(t.mail.at(-1).html, /Invoice 1/);
  assert.equal((await tickAt(t, Date.UTC(2027, 1, 6))).invoiceReminders, 0, "once");

  await post(t, "workshop-request", { ...REQUEST, email: "dina@example.invalid", org: "Hope Centre" });
  const other = (await t.json("workshop-requests", owner)).items.find((x) => x.org === "Hope Centre");
  await post(t, "workshop-invoice", { id: other.id, due: "2027-02-01", items: [{ label: "Taster", amount: 500 }] }, owner);
  await post(t, "invoice-status", { id: other.id, status: "sent" }, owner);
  const paid = await (await post(t, "invoice-status", { id: other.id, status: "paid" }, owner)).json();
  assert.equal(typeof paid.invoice.paidAt, "number");
  assert.equal((await tickAt(t, Date.UTC(2027, 1, 7))).invoiceReminders, 0, "paid invoices get no reminder");
});

test("gallery for people who signed in, the resource pack once, and the host's history", async () => {
  const t = make();
  const { r, id, k } = await booked(t);
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  const dina = await signIn(t, "dina@example.invalid", "Dina K");
  await post(t, "attend", { id, k }, { cookie: sam });
  assert.equal((await post(t, "workshop-gallery-add", { id, image: "data:image/webp;base64,AAAA" })).status, 401);
  const { photo } = await (await post(t, "workshop-gallery-add", { id, image: "data:image/webp;base64,AAAA" }, owner)).json();
  assert.match(photo, /^[a-f0-9]{16}$/);
  assert.deepEqual((await t.json("attend", { query: `&id=${id}&k=${k}`, cookie: sam })).photos, [photo]);
  assert.deepEqual((await t.json("attend", { query: `&id=${id}&k=${k}`, cookie: dina })).photos, [], "only people who signed in");
  assert.equal((await t.call("workshop-photo", { query: `&p=${photo}` })).status, 200);
  assert.deepEqual((await t.json("workshop-detail", { ...owner, query: `&id=${id}` })).photos, [photo], "the owner sees the gallery");
  await post(t, "workshop-gallery-remove", { id, photo }, owner);
  assert.deepEqual((await t.json("attend", { query: `&id=${id}&k=${k}`, cookie: sam })).photos, []);
  assert.equal((await t.call("workshop-photo", { query: `&p=${photo}` })).status, 404);

  await post(t, "workshop-walkin", { id, name: "Lee Walker", email: "lee@example.invalid" }, owner);
  await post(t, "workshop-walkin", { id, name: "No Email" }, owner);
  const before = t.mail.length;
  const pack = await (await post(t, "workshop-pack", { id, note: "Thanks for coming!" }, owner)).json();
  assert.equal(pack.sent, 2, "Sam and the walk-in with an email");
  assert.deepEqual(t.mail.slice(before).map((m) => m.to).sort(), ["lee@example.invalid", "sam@example.invalid"]);
  assert.match(t.mail.at(-1).html, /Thanks for coming!/);
  assert.equal((await post(t, "workshop-pack", { id, note: "again" }, owner)).status, 409, "once per workshop");

  await post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid" }, owner);
  await post(t, "workshop-invoice", { id, items: [{ label: "Half day", amount: 1500 }] }, owner);
  await post(t, "workshop-request", { ...REQUEST, org: "Grace Hall", city: "Sharjah" });
  const again = (await t.json("workshop-requests", owner)).items.find((x) => x.id !== r.id);
  const view = await t.json("booking", { query: `&t=${again.token}` });
  assert.equal(view.history.length, 1);
  assert.deepEqual([view.history[0].title, view.history[0].invoice.total, view.history[0].invoice.currency], ["AI for admins", 1500, "AED"]);
  assert.deepEqual((await t.json("booking", { query: `&t=${r.token}` })).history, [], "a workshop is not in its own history");
});
