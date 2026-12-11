import test from "node:test";
import assert from "node:assert/strict";
import { createLedgerActions, withAudit } from "../api/_ledger.ts";
import { createCrewActions } from "../api/_crew.ts";
import { createDealActions } from "../api/_deals.ts";
import { createCareActions } from "../api/_care.ts";
import { createOpsActions } from "../api/_ops.ts";
import { createHostingActions } from "../api/_hosting.ts";
import { createBookingActions } from "../api/_bookings.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createOutreachActions } from "../api/_outreach.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { setup, signIn } from "./community-test-kit.mjs";

// Batch 8 (docs/superpowers/specs/2026-12-07-workshops-8-design.md). Every part is wrapped in withAudit, as api/community.ts does.
const OWNER = "owner@example.invalid";
const audited = (f) => (c) => withAudit(c, f(c));
const make = () => setup([
  createLedgerActions, (c) => createCrewActions({ ...c, ownerEmail: OWNER }), (c) => createDealActions({ ...c, ownerEmail: OWNER }), createCareActions,
  createOpsActions, createHostingActions, createCoursesActions, (c) => createOutreachActions({ ...c, ownerEmail: OWNER }),
  (c) => createBookingActions({ ...c, ownerEmail: OWNER }), (c) => createWorkshopActions({ ...c, ownerEmail: OWNER }),
].map(audited));
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = { name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall, Dubai", orgType: "church", city: "Dubai", size: 25, format: "in-person" };
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const FUTURE = 1_900_000_000_000;
const key = (id) => `community:v1:wreq:${id}`;

async function booked(t, { when = FUTURE, request = {}, book = true } = {}) {
  assert.equal((await post(t, "workshop-request", { ...REQUEST, ...request })).status, 200);
  const [r] = (await t.json("workshop-requests", owner)).items;
  if (book) await post(t, "workshop-book", { id: r.id, title: "AI for admins", when, place: "Hall", prep: "" }, owner);
  const req = (await t.json("workshop-requests", owner)).items[0];
  const view = await t.json("booking", { query: `&t=${req.token}` });
  return { ...req, view, k: view.attendUrl ? new URL(view.attendUrl).searchParams.get("k") : "" };
}
const settings = (t) => post(t, "invoice-settings", { name: "Light Dunes", email: "billing@example.invalid", currency: "AED" }, owner);
const invoice = (t, id, amount, extra = {}) => post(t, "workshop-invoice", { id, due: "2027-02-01", items: [{ label: "Half day", amount }], ...extra }, owner);
const view = async (t, r) => t.json("booking", { query: `&t=${r.token}` });

test("credit notes: numbered from the invoice counter, capped, on the host page, and off revenue", async () => {
  const t = make();
  await settings(t);
  const r = await booked(t);
  assert.equal((await post(t, "credit-note", { id: r.id, amount: 100, reason: "Late start" }, owner)).status, 400);
  await invoice(t, r.id, 1000);
  await post(t, "invoice-payment", { id: r.id, amount: 1000 }, owner);
  assert.equal((await post(t, "credit-note", { id: r.id, amount: 100, reason: "Late start" })).status, 401);
  const first = await (await post(t, "credit-note", { id: r.id, amount: 300, reason: "One hour short" }, owner)).json();
  assert.deepEqual(first.credits.map((c) => [c.number, c.amount]), [[2, 300]]);
  const over = await post(t, "credit-note", { id: r.id, amount: 701, reason: "Too much" }, owner);
  assert.match((await over.json()).error, /700\.00/);
  assert.equal((await view(t, r)).credits.length, 1);
  const rev = await t.json("revenue", owner);
  assert.deepEqual([rev.months.at(-1).invoiced, rev.months.at(-1).received], [700, 700]);
});

test("deposits: the host page says unconfirmed until the payments reach the deposit, with the deposit link", async () => {
  const t = make();
  await settings(t);
  const r = await booked(t);
  await post(t, "deposit-settings-save", { percent: 30 }, owner);
  assert.equal((await post(t, "deposit-settings-save", { percent: 130 }, owner)).status, 400);
  assert.equal((await invoice(t, r.id, 1000, { depositUrl: "http://pay.example.invalid" })).status, 400);
  await invoice(t, r.id, 1000, { depositUrl: "https://pay.ziina.example.invalid/d", payUrl: "https://pay.ziina.example.invalid/all" });
  assert.deepEqual((await view(t, r)).deposit, { percent: 30, amount: 300, currency: "AED", paid: false, url: "https://pay.ziina.example.invalid/d" });
  await post(t, "invoice-payment", { id: r.id, amount: 300 }, owner);
  assert.equal((await view(t, r)).deposit.paid, true);
  await post(t, "invoice-payment", { id: r.id, amount: 1000 }, owner);
  assert.equal((await view(t, r)).deposit, null);
});

test("costs give each workshop's profit; add-ons offered on the proposal become invoice lines once", async () => {
  const t = make();
  await settings(t);
  const cat = await (await post(t, "addons-save", { items: [{ name: "Extra hour", price: 400 }, { name: "Workbooks", price: 150 }, { name: "x", price: 1 }] }, owner)).json();
  assert.equal(cat.items.length, 2);
  const [hour, books] = cat.items;
  // Renaming keeps the id.
  assert.equal((await (await post(t, "addons-save", { items: [{ id: hour.id, name: "Extra hour (90 min)", price: 450 }, books] }, owner)).json()).items[0].id, hour.id);
  const r = await booked(t, { book: false });
  await post(t, "proposal-save", { id: r.id, format: "Half day", price: "AED 2000", addons: [hour.id, books.id] }, owner);
  const offered = (await view(t, r)).proposal.addons;
  assert.deepEqual(offered.map((a) => [a.name, a.price]), [["Extra hour (90 min)", 450], ["Workbooks", 150]]);
  await post(t, "proposal-accept", { t: r.token, addons: [books.id, "nope"] });
  assert.deepEqual((await view(t, r)).addons.map((a) => a.name), ["Workbooks"]);
  await post(t, "workshop-book", { id: r.id, title: "AI for admins", when: NOW + 10 * DAY, place: "Hall", prep: "" }, owner);
  const inv = (await (await invoice(t, r.id, 2000)).json()).invoice;
  assert.deepEqual(inv.items, [{ label: "Half day", amount: 2000 }, { label: "Add-on: Workbooks", amount: 150 }]);
  const again = (await (await post(t, "workshop-invoice", { id: r.id, due: "2027-02-01", items: inv.items }, owner)).json()).invoice;
  assert.equal(again.items.length, 2);
  await post(t, "invoice-status", { id: r.id, status: "sent" }, owner);
  await post(t, "costs-save", { id: r.id, items: [{ label: "Taxi", amount: 120 }, { label: "Printing", amount: 80 }, { label: "", amount: 5 }] }, owner);
  const w = (await t.json("revenue", owner)).workshops[0];
  assert.deepEqual([w.income, w.costs, w.profit], [2150, 200, 1950]);
  const tiers = (await (await post(t, "prices-save", { tiers: [{ upTo: 40, price: 3000 }, { upTo: 15, price: 1500 }, { upTo: 0, price: 9 }] }, owner)).json()).tiers;
  assert.deepEqual(tiers, [{ upTo: 15, price: 1500 }, { upTo: 40, price: 3000 }]);
});

test("co-trainer page works with its own link until they're removed; the owner emails it", async () => {
  const t = make();
  const r = await booked(t, { request: { access: "Step-free entrance please" } });
  assert.equal((await post(t, "cotrainer-save", { id: r.id, name: "Jo", email: "bad" }, owner)).status, 400);
  const saved = await (await post(t, "cotrainer-save", { id: r.id, name: "Jo Reyes", email: "jo@example.invalid" }, owner)).json();
  const tok = new URL(saved.url).searchParams.get("t");
  const page = await t.json("cotrainer-view", { query: `&t=${tok}` });
  assert.equal(page.title, "AI for admins");
  assert.deepEqual(page.access, [{ name: "The host", text: "Step-free entrance please" }]);
  assert.match(page.attendUrl, /\/workshops\/attend\//);
  await post(t, "cotrainer-email", { id: r.id }, owner);
  assert.equal(t.mail.at(-1).to, "jo@example.invalid");
  assert.ok(t.mail.at(-1).html.includes(`/workshops/crew?t=${tok}`));
  await post(t, "cotrainer-save", { id: r.id, name: "" }, owner);
  assert.equal((await t.call("cotrainer-view", { query: `&t=${tok}` })).status, 404);
});

test("slow-reply nudge: one email to the owner for requests new over 2 days, each once", async () => {
  const t = make();
  const old = await booked(t, { book: false });
  await booked(t, { book: false, request: { org: "Fresh Org" } });
  const r = JSON.parse(t.store.kv.get(key(old.id)));
  t.store.kv.set(key(old.id), JSON.stringify({ ...r, at: NOW - 3 * DAY }));
  assert.equal((await t.json("workshop-tick")).slowReplies, 1);
  const mail = t.mail.at(-1);
  assert.equal(mail.to, OWNER);
  assert.match(mail.html, /Grace Hall, Dubai/);
  assert.doesNotMatch(mail.html, /Fresh Org/);
  assert.equal((await t.json("workshop-tick")).slowReplies, 0);
});

test("quiz templates per course; Arabic requests get the overdue and cancel emails in Arabic", async () => {
  const t = make();
  const qs = [{ q: "Where do shared files go?", options: ["Drive", "Email"], answer: 0 }];
  assert.equal((await post(t, "quiz-template-save", { course: "ai-for-teams", questions: [{ q: "x", options: ["a"], answer: 0 }] }, owner)).status, 400);
  await post(t, "quiz-template-save", { course: "ai-for-teams", questions: qs }, owner);
  assert.deepEqual((await t.json("quiz-template", { ...owner, query: "&course=ai-for-teams" })).questions, qs);

  await settings(t);
  const r = await booked(t, { request: { lang: "ar" } });
  await invoice(t, r.id, 500, { due: "2027-01-01" });
  await post(t, "invoice-status", { id: r.id, status: "sent" }, owner);
  await post(t, "invoice-remind", { id: r.id }, owner);
  assert.match(t.mail.at(-1).subject, /الفاتورة رقم/);
  assert.match(t.mail.at(-1).html, /dir="rtl"/);
  await post(t, "booking-cancel", { t: r.token, reason: "" });
  const hostMail = t.mail.find((m) => m.to === REQUEST.email && m.subject.startsWith("تم الإلغاء"));
  assert.ok(hostMail);
});

test("homework: after the start, once per person who signed in; the owner's note is emailed", async () => {
  const t = make();
  const r = await booked(t, { when: NOW - DAY });
  const later = await booked(t, { when: FUTURE, request: { email: "other@example.invalid" } });
  const member = await signIn(t, "maria@example.invalid", "Maria Santos");
  await post(t, "attend", { id: r.id, k: r.k }, { cookie: member });
  assert.equal((await post(t, "homework-submit", { id: r.id, k: r.k, answer: "Done" }, { cookie: member })).status, 404);
  await post(t, "homework-save", { id: r.id, text: "Share one prompt that saved you time." }, owner);
  await post(t, "homework-save", { id: later.id, text: "Later" }, owner);
  assert.equal((await t.json("attend", { cookie: member, query: `&id=${r.id}&k=${r.k}` })).homework.given, false);
  assert.equal((await post(t, "homework-submit", { id: r.id, k: r.k, answer: "x" }, { cookie: member })).status, 400);
  assert.equal((await post(t, "homework-submit", { id: r.id, k: r.k, answer: "My meeting notes prompt" }, { cookie: member })).status, 200);
  assert.equal((await post(t, "homework-submit", { id: r.id, k: r.k, answer: "Again" }, { cookie: member })).status, 409);
  const stranger = await signIn(t, "sam@example.invalid", "Sam Lee");
  assert.equal((await post(t, "homework-submit", { id: r.id, k: r.k, answer: "Hi there" }, { cookie: stranger })).status, 403);
  assert.equal((await post(t, "homework-submit", { id: later.id, k: later.k, answer: "Early" }, { cookie: member })).status, 409);
  const list = await t.json("homework-list", { ...owner, query: `&id=${r.id}` });
  assert.deepEqual(list.items.map((h) => [h.name, h.answer]), [["Maria Santos", "My meeting notes prompt"]]);
  await post(t, "homework-review", { id: r.id, email: "maria@example.invalid", note: "Great prompt!" }, owner);
  assert.equal(t.mail.at(-1).to, "maria@example.invalid");
  assert.match(t.mail.at(-1).html, /Great prompt!/);
  assert.ok((await t.json("homework-list", { ...owner, query: `&id=${r.id}` })).items[0].reviewed);
});

test("host data: download without owner notes, ask to delete, erase keeps money but drops personal details", async () => {
  const t = make();
  await settings(t);
  const r = await booked(t, { request: { access: "Captions" } });
  await post(t, "workshop-request-update", { id: r.id, note: "Pays late" }, owner);
  const dl = await t.call("booking-export", { query: `&t=${r.token}` });
  assert.match(dl.headers.get("content-disposition"), /attachment/);
  const mine = await dl.json();
  assert.equal(mine.email, REQUEST.email);
  assert.equal(mine.ownerNote, undefined);
  await post(t, "booking-erase-ask", { t: r.token });
  assert.equal(t.mail.at(-1).to, OWNER);
  assert.ok((await view(t, r)).eraseAsked);
  assert.equal((await post(t, "request-erase", { id: r.id }, owner)).status, 409);
  await invoice(t, r.id, 800);
  await post(t, "booking-cancel", { t: r.token, reason: "" });
  assert.equal((await post(t, "request-erase", { id: r.id }, owner)).status, 200);
  const gone = JSON.parse(t.store.kv.get(key(r.id)));
  assert.deepEqual([gone.name, gone.email, gone.access, gone.token, gone.org], ["Removed", "", undefined, undefined, REQUEST.org]);
  assert.ok(gone.invoice);
  assert.equal((await t.call("booking", { query: `&t=${r.token}` })).status, 404);
});

test("money audit log: owner and host money actions that succeed, newest first, nothing for failures", async () => {
  const t = make();
  await settings(t);
  const r = await booked(t);
  await invoice(t, r.id, 1000);
  await post(t, "code-save", { code: "save10", kind: "promo", percent: 10 }, owner);
  await post(t, "booking-code", { t: r.token, code: "SAVE10" });
  await post(t, "credit-note", { id: r.id, amount: 5000, reason: "Too much" }, owner);
  assert.equal((await t.call("audit")).status, 401);
  const log = (await t.json("audit", owner)).items;
  assert.deepEqual(log.map((x) => [x.who, x.action, x.ref]), [["host", "booking-code", r.id], ["owner", "code-save", "SAVE10"], ["owner", "workshop-invoice", r.id]]);
  assert.match(log[2].detail, /1 lines/);
  assert.doesNotMatch(JSON.stringify(log), new RegExp(r.token));
});
