import test from "node:test";
import assert from "node:assert/strict";
import { createDealActions } from "../api/_deals.ts";
import { createCareActions } from "../api/_care.ts";
import { createOpsActions } from "../api/_ops.ts";
import { createHostingActions } from "../api/_hosting.ts";
import { createBookingActions } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createSessionActions } from "../api/_sessions.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { setup, signIn } from "./community-test-kit.mjs";

// Batch 7 (docs/superpowers/specs/2026-12-06-workshops-7-design.md).
const OWNER = "owner@example.invalid";
const make = () => setup([
  (c) => createDealActions({ ...c, ownerEmail: OWNER }), createCareActions, createOpsActions, createHostingActions, createSessionActions, createCoursesActions,
  (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = { name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall, Dubai", orgType: "church", city: "Dubai", size: 25, format: "in-person" };
const NOW = 1_800_000_000_000; // mid January 2027
const DAY = 86_400_000;
const FUTURE = 1_900_000_000_000;

/** A request (newest first in the owner's list), booked unless book is false. */
async function booked(t, { when = FUTURE, request = {}, book = true } = {}) {
  const res = await post(t, "workshop-request", { ...REQUEST, ...request });
  assert.equal(res.status, 200, await res.clone().text());
  const [r] = (await t.json("workshop-requests", owner)).items;
  if (book) await post(t, "workshop-book", { id: r.id, title: "AI for admins", when, place: "Hall", prep: "" }, owner);
  const req = (await t.json("workshop-requests", owner)).items[0];
  const view = await t.json("booking", { query: `&t=${req.token}` });
  return { ...req, view, k: view.attendUrl ? new URL(view.attendUrl).searchParams.get("k") : "" };
}
const invoice = (t, id, amount, extra = {}) => post(t, "workshop-invoice", { id, due: "2027-02-01", items: [{ label: "Half day", amount }], ...extra }, owner);
const settings = (t) => post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid", currency: "AED" }, owner);
const sum = (items) => items.reduce((n, x) => n + x.amount, 0);

test("a promo code from the request form takes its line off the invoice, once, within its limit", async () => {
  const t = make();
  await settings(t);
  assert.equal((await post(t, "code-save", { code: "save10", kind: "promo", percent: 10, limit: 1 })).status, 401);
  assert.equal((await post(t, "code-save", { code: "x", kind: "promo", percent: 10 }, owner)).status, 400);
  await post(t, "code-save", { code: "save10", kind: "promo", percent: 10, limit: 1, expires: "2027-12-31" }, owner);
  const r = await booked(t, { request: { code: "save10" } });
  assert.deepEqual(r.view.code, { code: "SAVE10", kind: "promo", sponsor: null });
  const bad = await post(t, "workshop-request", { ...REQUEST, email: "other@example.invalid", code: "SAVE10" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /used up/);

  const inv = (await (await invoice(t, r.id, 1000)).json()).invoice;
  assert.deepEqual(inv.items.at(-1), { label: "Promo SAVE10 (10% off)", amount: -100 });
  // Saving again with the lines as shown (negative one included) still gives one discount.
  const again = (await (await post(t, "workshop-invoice", { id: r.id, due: "2027-02-01", items: inv.items }, owner)).json()).invoice;
  assert.equal(sum(again.items), 900);
  assert.equal((await post(t, "booking-code", { t: r.token, code: "SAVE10" })).status, 400);
  assert.equal((await t.json("codes", owner)).items[0].used, 1);

  await post(t, "code-save", { code: "OLD", kind: "promo", amount: 50, expires: "2026-01-01" }, owner);
  assert.match((await (await post(t, "workshop-request", { ...REQUEST, code: "old" })).json()).error, /expired/);
});

test("a sponsor code covers part of a host's invoice and the sponsor gets their own invoice once", async () => {
  const t = make();
  await settings(t);
  assert.equal((await post(t, "code-save", { code: "ACME", kind: "sponsor", amount: 500, sponsorName: "Acme" }, owner)).status, 400);
  await post(t, "code-save", { code: "ACME", kind: "sponsor", amount: 500, sponsorName: "Acme Trading", sponsorEmail: "pay@acme.example.invalid" }, owner);
  const r = await booked(t);
  await invoice(t, r.id, 1500);
  const given = await (await post(t, "booking-code", { t: r.token, code: "acme" })).json();
  assert.equal(given.code.sponsor, "Acme Trading");
  assert.deepEqual(given.invoice.items.at(-1), { label: "Covered by Acme Trading", amount: -500 });

  assert.equal((await post(t, "sponsor-bill", { code: "ACME" })).status, 401);
  const bill = (await (await post(t, "sponsor-bill", { code: "ACME" }, owner)).json()).invoice;
  assert.deepEqual(bill.items, [{ label: `Grace Hall, Dubai: AI for admins (invoice 1)`, amount: 500 }]);
  assert.equal(bill.number, 2);
  const mail = t.mail.at(-1);
  assert.equal(mail.to, "pay@acme.example.invalid");
  assert.match(mail.html, /From: Light Dunes, United Arab Emirates, billing@example\.invalid/);
  assert.equal((await post(t, "sponsor-bill", { code: "ACME" }, owner)).status, 404);
  await post(t, "sponsor-invoice-paid", { number: 2 }, owner);
  assert.equal((await t.json("sponsor-invoices", owner)).items[0].status, "paid");
  const rev = await t.json("revenue", owner);
  assert.deepEqual(rev.months.at(-1), { month: "2027-01", invoiced: 500, received: 500, outstanding: 0, costs: 0 });
});

test("overdue invoices: the owner sends a reminder by hand; revenue and aging add up", async () => {
  const t = make();
  await settings(t);
  const r = await booked(t, { when: NOW - 20 * DAY });
  await invoice(t, r.id, 1500, { due: "2027-01-01", payUrl: "https://pay.example.invalid/1" });
  assert.deepEqual((await t.json("invoices-overdue", owner)).items, []); // not sent yet
  await post(t, "invoice-email", { id: r.id }, owner);
  const [row] = (await t.json("invoices-overdue", owner)).items;
  assert.equal(row.number, 1);
  assert.equal(row.balance, 1500);
  assert.ok(row.days >= 14 && row.days <= 15, String(row.days));

  const sent = await (await post(t, "invoice-remind", { id: r.id }, owner)).json();
  assert.equal(sent.reminders.length, 1);
  assert.equal(t.mail.at(-1).subject, "Invoice 1 is past its due date");
  assert.match(t.mail.at(-1).html, /Pay now/);
  assert.equal((await t.json("invoices-overdue", owner)).items[0].reminders, 1);

  await post(t, "invoice-payment", { id: r.id, amount: 500 }, owner);
  const rev = await t.json("revenue", owner);
  assert.equal(rev.months.length, 12);
  assert.deepEqual(rev.months.at(-1), { month: "2027-01", invoiced: 1500, received: 500, outstanding: 1000, costs: 0 });
  assert.deepEqual(rev.aging, { notDue: 0, d30: 1000, d60: 0, over60: 0 });
  await post(t, "invoice-payment", { id: r.id, amount: 1500 }, owner);
  assert.equal((await post(t, "invoice-remind", { id: r.id }, owner)).status, 404);
});

test("a host cancels: the policy sets the fee, the invoice becomes the fee, the date opens again", async () => {
  const t = make();
  await settings(t);
  await post(t, "cancel-policy-save", { tiers: [{ days: 7, percent: 50 }, { days: 0, percent: 100 }, { days: 14, percent: 0 }, { days: 400, percent: 5 }] }, owner);
  assert.deepEqual((await t.json("cancel-policy", owner)).tiers, [{ days: 14, percent: 0 }, { days: 7, percent: 50 }, { days: 0, percent: 100 }]);
  await post(t, "wdates-save", { dates: [{ date: "2027-01-25", slot: "morning" }] }, owner);
  const [d] = (await t.json("workshops-page")).dates;
  const r = await booked(t, { when: NOW + 10 * DAY, request: { dateId: d.id } });
  assert.deepEqual((await t.json("workshops-page")).dates, []);
  assert.equal(r.view.policy.length, 3);
  await invoice(t, r.id, 1000);

  const res = await (await post(t, "booking-cancel", { t: r.token, reason: "Hall flooded" })).json();
  assert.deepEqual([res.cancel.percent, res.cancel.fee], [50, 500]);
  assert.deepEqual(res.invoice.items, [{ label: "Cancellation fee (50% of AED 1000.00)", amount: 500 }]);
  const after = (await t.json("workshop-requests", owner)).items[0];
  assert.equal(after.status, "cancelled");
  assert.equal((await t.json("workshops-page")).dates.length, 1);
  assert.ok(t.mail.some((m) => m.to === OWNER && /cancelled their workshop/.test(m.subject) && /Hall flooded/.test(m.html)));
  assert.equal((await post(t, "booking-cancel", { t: r.token })).status, 404);
});

test("terms: accepting the proposal needs the tick and a name, and the host page shows who accepted", async () => {
  const t = make();
  await post(t, "terms-save", { text: "Payment within 14 days." }, owner);
  const r = await booked(t, { book: false });
  await post(t, "proposal-save", { id: r.id, format: "Half day", price: "AED 1500" }, owner);
  assert.equal((await post(t, "proposal-accept", { t: r.token })).status, 400);
  assert.equal((await post(t, "proposal-accept", { t: r.token, agree: true, name: "R" })).status, 400);
  assert.equal((await post(t, "proposal-accept", { t: r.token, agree: true, name: "Ruth Ade" })).status, 200);
  const view = await t.json("booking", { query: `&t=${r.token}` });
  assert.equal(view.terms, "Payment within 14 days.");
  assert.equal(view.termsAccepted.name, "Ruth Ade");
});

test("bundles: a host's package counts its workshops and refuses one too many", async () => {
  const t = make();
  const a = await booked(t);
  const b = await booked(t);
  const c = await booked(t);
  assert.equal((await post(t, "bundle-save", { name: "2 workshops", email: "nope", size: 2 }, owner)).status, 400);
  const { bundle } = await (await post(t, "bundle-save", { name: "2 workshops", email: "Ruth@example.invalid", org: "Grace Hall", size: 2, price: 2500, paid: true }, owner)).json();
  assert.deepEqual((await t.json("booking", { query: `&t=${a.token}` })).bundle, { name: "2 workshops", size: 2, used: 0 });
  await post(t, "bundle-use", { bundle: bundle.id, id: a.id }, owner);
  await post(t, "bundle-use", { bundle: bundle.id, id: b.id }, owner);
  assert.equal((await post(t, "bundle-use", { bundle: bundle.id, id: c.id }, owner)).status, 409);
  const [row] = (await t.json("bundles", owner)).items;
  assert.deepEqual(row.used.map((u) => u.title), ["AI for admins", "AI for admins"]);
  assert.deepEqual((await t.json("booking", { query: `&t=${a.token}` })).bundle, { name: "2 workshops", size: 2, used: 2 });
  await post(t, "bundle-use", { bundle: bundle.id, id: b.id, undo: true }, owner);
  assert.equal((await post(t, "bundle-use", { bundle: bundle.id, id: c.id }, owner)).status, 200);
  assert.equal((await t.json("revenue", owner)).months.at(-1).received, 2500);
});

test("pre-workshop survey: no sign-in, once per email, feeds the before score, access needs and experience", async () => {
  const t = make();
  const r = await booked(t, { request: { access: "Step-free entrance please" } });
  assert.equal((await t.json("wsurvey", { query: `&id=${r.id}&k=${r.k}` })).open, true);
  assert.equal((await t.call("wsurvey", { query: `&id=${r.id}&k=0000000000000000` })).status, 404);
  assert.ok(r.view.surveyUrl.endsWith(`/workshops/survey/${r.id}?k=${r.k}`));
  const answer = { id: r.id, k: r.k, name: "Sam Lee", email: "sam@example.invalid", level: 2, hope: "Write emails faster", experience: "Tried a chatbot once", access: "Large print" };
  assert.equal((await post(t, "wsurvey", answer)).status, 200);
  assert.equal((await post(t, "wsurvey", answer)).status, 409);
  assert.equal((await post(t, "wsurvey", { ...answer, email: "", name: "Ana", level: 4, access: "", experience: "" })).status, 200);
  const member = await signIn(t, "maria@example.invalid", "Maria Santos");
  await post(t, "attend", { id: r.id, k: r.k, access: "Captions on videos" }, { cookie: member });
  const d = await t.json("workshop-detail", { ...owner, query: `&id=${r.id}` });
  assert.equal(d.presurvey.count, 2);
  assert.equal(d.presurvey.level, 3);
  assert.deepEqual(d.experiences, ["Tried a chatbot once"]);
  assert.deepEqual(d.access, [
    { name: "Ruth Ade (host)", text: "Step-free entrance please" }, { name: "Sam Lee", text: "Large print" }, { name: "Maria Santos", text: "Captions on videos" },
  ]);
  const past = await booked(t, { when: NOW - DAY });
  assert.equal((await post(t, "wsurvey", { ...answer, id: past.id, k: past.k })).status, 409);
});

test("30-day follow-up goes once to the people who signed in", async () => {
  const t = make();
  const r = await booked(t, { when: NOW - 40 * DAY });
  const member = await signIn(t, "maria@example.invalid", "Maria Santos");
  await post(t, "attend", { id: r.id, k: r.k }, { cookie: member });
  await post(t, "workshop-walkin", { id: r.id, name: "Joe Walk", email: "joe@example.invalid" }, owner);
  const recent = await booked(t, { when: NOW - 5 * DAY });
  const list = (await t.json("followups", owner)).items;
  assert.deepEqual(list.map((x) => [x.id, x.people]), [[r.id, 2]]);
  assert.equal((await post(t, "followup-send", { id: recent.id }, owner)).status, 409);
  const before = t.mail.length;
  assert.equal((await (await post(t, "followup-send", { id: r.id }, owner)).json()).sent, 2);
  assert.deepEqual(t.mail.slice(before).map((m) => m.to).sort(), ["joe@example.invalid", "maria@example.invalid"]);
  assert.match(t.mail.at(-1).subject, /A month after "AI for admins"/);
  assert.equal((await post(t, "followup-send", { id: r.id }, owner)).status, 409);
});

test("live quiz: one answer per question, counts and a first-name scoreboard after the reveal", async () => {
  const t = make();
  const r = await booked(t);
  const qs = [{ q: "Best first step?", options: ["Panic", "Write a clear prompt"], answer: 1 }, { q: "Check the output?", options: ["Always", "Never"], answer: 0 }];
  assert.equal((await post(t, "live-quiz-save", { id: r.id, questions: [{ q: "Bad", options: ["only one"], answer: 0 }] }, owner)).status, 400);
  await post(t, "live-quiz-save", { id: r.id, questions: qs }, owner);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  const ben = await signIn(t, "ben@example.invalid", "Ben Okafor");
  for (const c of [maria, ben]) await post(t, "attend", { id: r.id, k: r.k }, { cookie: c });
  const q = `&id=${r.id}&k=${r.k}`;
  assert.equal((await t.json("live-quiz", { cookie: maria, query: q })).step, -1);
  await post(t, "live-quiz-step", { id: r.id, step: 0 }, owner);
  const shown = await t.json("live-quiz", { cookie: maria, query: q });
  assert.deepEqual([shown.q, shown.answer, shown.options.length], ["Best first step?", null, 2]);
  assert.equal((await post(t, "live-quiz-answer", { id: r.id, k: r.k, choice: 1 }, { cookie: maria })).status, 200);
  assert.equal((await post(t, "live-quiz-answer", { id: r.id, k: r.k, choice: 0 }, { cookie: maria })).status, 409);
  await post(t, "live-quiz-answer", { id: r.id, k: r.k, choice: 0 }, { cookie: ben });
  assert.equal((await t.json("live-quiz-admin", { ...owner, query: `&id=${r.id}` })).answered, 2);
  await post(t, "live-quiz-step", { id: r.id, step: 0, reveal: true }, owner);
  assert.equal((await post(t, "live-quiz-answer", { id: r.id, k: r.k, choice: 1 }, { cookie: ben })).status, 409);
  const revealed = await t.json("live-quiz", { cookie: maria, query: q });
  assert.deepEqual([revealed.answer, revealed.mine, revealed.counts, revealed.board], [1, 1, [1, 1], [{ name: "Maria", score: 1 }]]);
  await post(t, "live-quiz-step", { id: r.id, step: 2 }, owner);
  assert.deepEqual((await t.json("live-quiz", { cookie: ben, query: q })).board, [{ name: "Maria", score: 1 }]);
  // Saving the quiz again starts fresh.
  await post(t, "live-quiz-save", { id: r.id, questions: qs }, owner);
  await post(t, "live-quiz-step", { id: r.id, step: 0 }, owner);
  assert.equal((await post(t, "live-quiz-answer", { id: r.id, k: r.k, choice: 1 }, { cookie: maria })).status, 200);
});

test("reviews page: feedback spread and only the testimonials the owner featured; travel checklist keeps known ticks", async () => {
  const t = make();
  const r = await booked(t, { when: NOW - DAY });
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  await post(t, "attend", { id: r.id, k: r.k }, { cookie: maria });
  await post(t, "workshop-feedback", { id: r.id, k: r.k, rating: 4 }, { cookie: maria });
  const link = (await (await post(t, "testimonial-link", { id: r.id }, owner)).json()).url;
  await post(t, "testimonial-send", { t: new URL(link).searchParams.get("t"), name: "Ruth Ade", role: "Admin", quote: "Clear and practical.", rating: 5 });
  const [x] = (await t.json("testimonials", owner)).items;
  assert.equal((await post(t, "testimonial-feature", { id: x.id, on: true }, owner)).status, 400);
  await post(t, "testimonial-review", { id: x.id, approve: true }, owner);
  let page = await t.json("reviews-page");
  assert.deepEqual([page.count, page.average, page.spread, page.testimonials.length], [1, 4, [0, 0, 0, 1, 0], 0]);
  await post(t, "testimonial-feature", { id: x.id, on: true }, owner);
  page = await t.json("reviews-page");
  assert.equal(page.testimonials[0].quote, "Clear and practical.");

  const trip = await (await post(t, "trip-save", { id: r.id, venue: "Hall B", arrival: "08:15", done: ["laptop", "laptop", "rocket"] }, owner)).json();
  assert.deepEqual(trip.trip.done, ["laptop"]);
  assert.equal((await post(t, "trip-save", { id: r.id }, {})).status, 401);
});
