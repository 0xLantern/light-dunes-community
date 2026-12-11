import test from "node:test";
import assert from "node:assert/strict";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { setup } from "./community-test-kit.mjs";

const make = (opts) => setup([(c) => createWorkshopActions({ ...c, ownerEmail: "owner@example.invalid" }), createCoursesActions], opts);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const REQUEST = {
  name: "Ruth Ade", email: "ruth@example.invalid", org: "Grace Hall", orgType: "church", city: "Dubai",
  size: 25, dates: "Any Saturday in March", format: "in-person", course: "ai-for-teams", note: "Our admin team.",
};

test("anyone can request a workshop; the owner is emailed and works the inbox", async () => {
  const t = make();
  await post(t, "course-save", { slug: "ai-for-teams", title: "AI tools for small teams", published: true, lessons: [{ id: "a", title: "One", body: "x" }] }, owner);
  assert.equal((await post(t, "workshop-request", { ...REQUEST, email: "nope" })).status, 400);
  assert.equal((await post(t, "workshop-request", REQUEST)).status, 200);
  // A filled honeypot looks like success but stores nothing.
  assert.equal((await post(t, "workshop-request", { ...REQUEST, website: "spam.example" })).status, 200);

  const mail = t.mail.at(-1);
  assert.equal(mail.to, "owner@example.invalid");
  assert.match(mail.subject, /Grace Hall/);
  assert.equal((await t.call("workshop-requests")).status, 401);
  const { items } = await t.json("workshop-requests", owner);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].status, items[0].course, items[0].courseTitle], ["new", "ai-for-teams", "AI tools for small teams"]);

  await post(t, "workshop-request-update", { id: items[0].id, status: "booked", note: "Call on Monday" }, owner);
  const [after] = (await t.json("workshop-requests", owner)).items;
  assert.deepEqual([after.status, after.note], ["booked", "Call on Monday"]);
  assert.equal((await post(t, "workshop-request-update", { id: items[0].id, status: "lost" }, owner)).status, 400);
  assert.equal((await t.json("course-stats", owner)).items[0].requests, 1);
});

test("requests are rate limited", async () => {
  const t = make({ limit: async () => false });
  assert.equal((await post(t, "workshop-request", REQUEST)).status, 429);
});

test("a one-time testimonial link, owner approval, and the public workshops page", async () => {
  const t = make();
  await post(t, "workshop-request", REQUEST);
  const [req] = (await t.json("workshop-requests", owner)).items;
  const { url } = await (await post(t, "testimonial-link", { id: req.id }, owner)).json();
  const token = new URL(url).searchParams.get("t");
  assert.deepEqual(await t.json("testimonial-form", { query: `&t=${token}` }), { org: "Grace Hall" });
  assert.equal((await post(t, "testimonial-send", { t: token, name: "Ruth", role: "Admin lead", quote: "Practical and kind.", rating: 5 })).status, 200);
  assert.equal((await post(t, "testimonial-send", { t: token, name: "Ruth", quote: "Again", rating: 5 })).status, 404);

  await post(t, "workshop-content-save", {
    intro: "Hands-on sessions for your team.", formats: [{ name: "Half day", length: "3 hours", detail: "One topic, in depth." }],
    past: [{ id: "w1", title: "AI for admins", org: "Grace Hall", date: "2026-11-01" }],
  }, owner);
  let page = await t.json("workshops-page");
  assert.deepEqual(page.testimonials, []);
  assert.equal(page.formats[0].name, "Half day");
  assert.equal(page.past[0].photo, false);

  const [testi] = (await t.json("testimonials", owner)).items;
  await post(t, "testimonial-review", { id: testi.id, approve: true }, owner);
  page = await t.json("workshops-page");
  assert.deepEqual(page.testimonials.map((x) => [x.name, x.org, x.quote]), [["Ruth", "Grace Hall", "Practical and kind."]]);

  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal((await post(t, "workshop-photo-add", { id: "w1", image: png }, owner)).status, 200);
  assert.equal((await t.json("workshops-page")).past[0].photo, true);
  assert.equal((await t.call("workshop-photo", { query: "&p=w1" })).headers.get("content-type"), "image/png");
});

test("link previews get Open Graph tags for a course", async () => {
  const t = make();
  await post(t, "course-save", { slug: "ai-for-teams", title: "AI tools for small teams", summary: "Short & free.", published: true, lessons: [{ id: "a", title: "One", body: "x" }] }, owner);
  const html = await (await t.call("share", { query: "&path=/courses/ai-for-teams" })).text();
  assert.match(html, /<meta property="og:title" content="AI tools for small teams">/);
  assert.match(html, /content="Short &#38; free\."/);
  const page = await (await t.call("share", { query: "&path=/workshops" })).text();
  assert.match(page, /og:title" content="Workshops/);
});
