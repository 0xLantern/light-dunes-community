import test from "node:test";
import assert from "node:assert/strict";
import { createOpsActions } from "../api/_ops.ts";
import { createHostingActions, hostingTick } from "../api/_hosting.ts";
import { createBookingActions } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createSessionActions } from "../api/_sessions.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { setup, signIn } from "./community-test-kit.mjs";

// Batch 5 (docs/superpowers/specs/2026-12-06-workshops-5-design.md): the owner's ops tools, reschedule requests, the testimonial ask.
const OWNER = "owner@example.invalid";
const make = () => setup([
  createOpsActions, createHostingActions, createSessionActions, createCoursesActions,
  (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = { name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall, Dubai", orgType: "church", city: "Dubai", size: 25, format: "in-person" };
const WHEN = 1_900_000_000_000;

async function booked(t) {
  await post(t, "workshop-request", REQUEST);
  const [r] = (await t.json("workshop-requests", owner)).items;
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when: WHEN, place: "Hall", prep: "" }, owner);
  return (await t.json("workshop-requests", owner)).items[0];
}
async function invoiced(t) {
  const r = await booked(t);
  await post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid", currency: "AED" }, owner);
  await post(t, "workshop-invoice", { id: r.id, due: "2027-02-01", items: [{ label: "Half day", amount: 1500 }] }, owner);
  return r;
}

test("the calendar feed needs its key, lists workshops and sessions, and the key can be rotated", async () => {
  const t = make();
  await booked(t);
  await post(t, "psession-save", { title: "Open evening", when: WHEN + 86_400_000, place: "Online", published: true }, owner);
  assert.equal((await t.call("cal-feed-link")).status, 401);
  const { url } = await t.json("cal-feed-link", owner);
  const k = new URL(url).searchParams.get("k");
  assert.equal((await t.call("cal-feed", { query: "&k=wrong" })).status, 404);
  const res = await t.call("cal-feed", { query: `&k=${k}` });
  assert.match(res.headers.get("content-type"), /text\/calendar/);
  const ics = await res.text();
  assert.match(ics, /SUMMARY:AI for admins · Grace Hall\\, Dubai/);
  assert.match(ics, /SUMMARY:Open evening/);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  const next = (await (await post(t, "cal-feed-link", { rotate: true }, owner)).json()).url;
  assert.notEqual(next, url);
  assert.equal((await t.call("cal-feed", { query: `&k=${k}` })).status, 404, "the old link stops working");
});

test("emailing an invoice marks it sent; part payments show a balance until it's paid", async () => {
  const t = make();
  const r = await invoiced(t);
  assert.equal((await post(t, "invoice-email", { id: r.id })).status, 401);
  const sent = await (await post(t, "invoice-email", { id: r.id }, owner)).json();
  assert.equal(sent.invoice.status, "sent");
  const mail = t.mail.at(-1);
  assert.equal(mail.to, "ruth@example.invalid");
  assert.match(mail.html, /AED 1500\.00/);
  assert.match(mail.html, /United Arab Emirates, billing@example\.invalid/);

  assert.equal((await post(t, "invoice-payment", { id: r.id, amount: -1 }, owner)).status, 400);
  const part = await (await post(t, "invoice-payment", { id: r.id, amount: 500 }, owner)).json();
  assert.deepEqual([part.invoice.paid, part.invoice.status], [500, "sent"]);
  await post(t, "invoice-email", { id: r.id }, owner);
  assert.match(t.mail.at(-1).html, /Balance<\/th><th[^>]*>AED 1000\.00/);
  const due = Date.parse("2027-02-04T00:00:00Z") + 1000;
  await hostingTick({ redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => due }, "https://x.invalid");
  assert.match(t.mail.at(-1).html, /the balance is AED 1000\.00/);
  const full = await (await post(t, "invoice-payment", { id: r.id, amount: 1500 }, owner)).json();
  assert.equal(full.invoice.status, "paid");
  assert.ok(full.invoice.paidAt);
});

test("CSV export: one row per request, quoted where needed, formulas defused", async () => {
  const t = make();
  await invoiced(t);
  await post(t, "workshop-request", { ...REQUEST, name: "=SUM(A1)", email: "dina@example.invalid", org: "Hope \"Centre\"" });
  assert.equal((await t.call("invoices-csv")).status, 401);
  const res = await t.call("invoices-csv", owner);
  assert.match(res.headers.get("content-disposition"), /attachment; filename="workshops-/);
  const lines = (await res.text()).trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Request,Organisation,Contact/);
  assert.ok(lines.some((l) => l.includes('"Grace Hall, Dubai"') && l.includes(",AED,1500.00,0.00,draft,")), lines.join("\n"));
  assert.ok(lines.some((l) => l.includes('"Hope ""Centre"""') && l.includes("'=SUM(A1)")), lines.join("\n"));
});

test("month numbers on screen match the monthly email's lines", async () => {
  const t = make();
  await booked(t);
  assert.equal((await t.call("month-stats", { ...owner, query: "&month=2027-13" })).status, 400);
  const d = await t.json("month-stats", { ...owner, query: "&month=2027-01" });
  assert.equal(d.label, "January 2027");
  assert.ok(d.lines.includes("Workshop requests: 1"), d.lines.join("\n"));
});

test("the host asks to move the date; the owner approves or declines", async () => {
  const t = make();
  const r = await booked(t);
  await post(t, "wdates-save", { dates: [{ date: "2030-03-06", slot: "afternoon" }, { date: "2030-03-13", slot: "morning" }] }, owner);
  const view = await t.json("booking", { query: `&t=${r.token}` });
  assert.deepEqual(view.openDates.map((d) => d.date), ["2030-03-06", "2030-03-13"]);
  assert.equal((await post(t, "booking-reschedule", { t: r.token, dateId: "nope" })).status, 409);
  const [first, second] = view.openDates;
  assert.equal((await post(t, "booking-reschedule", { t: r.token, dateId: first.id, note: "Our hall is busy" })).status, 200);
  assert.equal(t.mail.at(-1).to, OWNER);
  assert.equal((await t.json("booking", { query: `&t=${r.token}` })).reschedule.date, "2030-03-06");

  assert.equal((await post(t, "reschedule-decide", { id: r.id, approve: false })).status, 401);
  assert.equal((await (await post(t, "reschedule-decide", { id: r.id, approve: false }, owner)).json()).approved, false);
  assert.match(t.mail.at(-1).html, /can't move the workshop/);
  assert.equal((await post(t, "reschedule-decide", { id: r.id, approve: true }, owner)).status, 404, "nothing pending now");

  await post(t, "booking-reschedule", { t: r.token, dateId: first.id });
  const ok = await (await post(t, "reschedule-decide", { id: r.id, approve: true }, owner)).json();
  assert.equal(ok.when, Date.UTC(2030, 2, 6, 10), "afternoon is 14:00 UAE");
  assert.match(t.mail.at(-1).subject, /^Moved:/);
  const after = await t.json("booking", { query: `&t=${r.token}` });
  assert.deepEqual(after.openDates.map((d) => d.id), [second.id], "the new date is taken");
  assert.equal(after.booking.when, Date.UTC(2030, 2, 6, 10));
});

test("good feedback offers a testimonial request, sent once", async () => {
  const t = make();
  const r = await booked(t);
  const { attendUrl } = await t.json("booking", { query: `&t=${r.token}` });
  const [, id, k] = /attend\/([a-f0-9]+)\?k=([a-f0-9]+)/.exec(attendUrl);
  const detail = () => t.json("workshop-detail", { ...owner, query: `&id=${id}` });
  for (const [i, rating] of [5, 4, 4].entries()) {
    const cookie = await signIn(t, `p${i}@example.invalid`, `Person ${i}`);
    await post(t, "attend", { id, k }, { cookie });
    assert.equal((await detail()).testimonialReady, false, "needs 3 answers");
    await post(t, "workshop-feedback", { id, k, rating }, { cookie });
  }
  assert.equal((await detail()).testimonialReady, true);
  assert.equal((await post(t, "testimonial-request", { id: r.id }, owner)).status, 200);
  assert.equal(t.mail.at(-1).to, "ruth@example.invalid");
  assert.match(t.mail.at(-1).html, /workshops\/thanks\?t=/);
  assert.equal((await detail()).testimonialReady, false);
  assert.equal((await post(t, "testimonial-request", { id: r.id }, owner)).status, 409);
});
