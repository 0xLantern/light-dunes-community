import test from "node:test";
import assert from "node:assert/strict";
import { createSkillActions } from "../api/_skills.ts";
import { setup, signIn } from "./community-test-kit.mjs";
import { K } from "../api/_community.ts";
const bell = (t, email) => (t.store.kv.get(`${K}n:${email}`) ?? []).map((r) => JSON.parse(r));

const OWNER = "owner@example.invalid";
const make = (opts) => setup([(ctx) => createSkillActions({ ...ctx, ownerEmail: OWNER })], opts);
const listing = { title: "Websites for churches", detail: "Five-page sites, fast.", skills: ["Web", "Design", ""], availability: "Weekends", rate: "Free for churches" };
const save = (t, cookie, body = listing) => t.call("skill-save", { method: "POST", cookie, body });
const verify = (t, code, verified = true) => t.call("skill-verify", { method: "POST", auth: "owner-secret", body: { code, verified } });

test("a member saves one listing; it waits for the owner and the owner is emailed", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  assert.equal((await t.call("skills")).status, 401);
  assert.equal((await save(t, maria, { ...listing, title: " " })).status, 400);
  assert.equal((await save(t, maria, { ...listing, rate: "x".repeat(61) })).status, 400);

  assert.equal((await save(t, maria)).status, 200);
  assert.equal(t.mail.at(-1).to, OWNER);
  assert.match(t.mail.at(-1).subject, /waiting/i);

  const mine = await t.json("skills", { cookie: maria });
  assert.deepEqual([mine.mine.title, mine.mine.verified, mine.mine.skills], ["Websites for churches", false, ["Web", "Design"]]);
  assert.deepEqual(mine.items, []);
  assert.deepEqual((await t.json("skills", { cookie: jo })).items, []);
  assert.equal((await t.json("skills", { cookie: jo })).mine, null);

  // Saving twice keeps one listing and doesn't email the owner again.
  const sent = t.mail.length;
  await save(t, maria, { ...listing, title: "Church websites" });
  assert.equal(t.mail.length, sent);
  assert.equal((await t.json("skills-admin", { auth: "owner-secret" })).items.length, 1);
});

test("only the owner verifies; verified listings show to everyone, without emails", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await save(t, maria);
  const { code } = (await t.json("skills", { cookie: maria })).mine;

  assert.equal((await t.call("skills-admin", { cookie: jo })).status, 401);
  assert.equal((await t.call("skill-verify", { method: "POST", cookie: jo, body: { code, verified: true } })).status, 401);
  const [admin] = (await t.json("skills-admin", { auth: "owner-secret" })).items;
  assert.deepEqual([admin.email, admin.verified], ["va@example.invalid", false]);

  assert.equal((await verify(t, code)).status, 200);
  const { items } = await t.json("skills", { cookie: jo });
  assert.deepEqual(items.map((s) => [s.name, s.title, s.rate, s.verified]), [["Maria Santos", "Websites for churches", "Free for churches", true]]);
  assert.equal(JSON.stringify(items).includes("example.invalid"), false);

  // Editing keeps the verified state; the owner can take it back.
  await save(t, maria, { ...listing, title: "Church websites" });
  assert.equal((await t.json("skills", { cookie: jo })).items[0].title, "Church websites");
  await verify(t, code, false);
  assert.deepEqual((await t.json("skills", { cookie: jo })).items, []);
  assert.equal((await verify(t, "ffffffff")).status, 404);
});

test("a request emails the provider with the requester's name and email", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await save(t, maria);
  const { code } = (await t.json("skills", { cookie: maria })).mine;

  // Unverified providers can't be asked yet.
  assert.equal((await t.call("skill-request", { method: "POST", cookie: jo, body: { code, message: "Hi" } })).status, 404);
  await verify(t, code);
  assert.equal((await t.call("skill-request", { method: "POST", cookie: jo, body: { code, message: " " } })).status, 400);
  assert.equal((await t.call("skill-request", { method: "POST", cookie: maria, body: { code, message: "Me" } })).status, 400);

  assert.equal((await t.call("skill-request", { method: "POST", cookie: jo, body: { code, message: "Can you help our <church> site?" } })).status, 200);
  const mail = t.mail.at(-1);
  assert.equal(mail.to, "va@example.invalid");
  assert.match(mail.html, /Jo Reyes/);
  assert.match(mail.html, /jo@example\.invalid/);
  assert.match(mail.html, /&#60;church&#62;/);
});

test("requests are rate limited, and a member removes their own listing", async () => {
  let ok = true;
  const t = make({ limit: async (name) => name !== "community-skill-request" || ok });
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await save(t, maria);
  const { code } = (await t.json("skills", { cookie: maria })).mine;
  await verify(t, code);
  ok = false;
  const sent = t.mail.length;
  assert.equal((await t.call("skill-request", { method: "POST", cookie: jo, body: { code, message: "Hi" } })).status, 429);
  assert.equal(t.mail.length, sent);

  assert.equal((await t.call("skill-remove", { method: "POST", cookie: maria, body: {} })).status, 200);
  assert.equal((await t.json("skills", { cookie: maria })).mine, null);
  assert.deepEqual((await t.json("skills-admin", { auth: "owner-secret" })).items, []);
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("skill:")), false);
});

test("verifying a listing tells the provider once; un-verifying is silent", async () => {
  const t = make();
  const maria = await signIn(t);
  await save(t, maria);
  const { code } = (await t.json("skills", { cookie: maria })).mine;
  await verify(t, code);
  await verify(t, code);
  assert.deepEqual(bell(t, "va@example.invalid").map((n) => [n.kind, n.href]), [["skills", "/workspace/skills"]]);
  await verify(t, code, false);
  assert.equal(bell(t, "va@example.invalid").length, 1);
});

test("after asking for help, a member leaves one thank-you note; the owner can remove it", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const ownerMember = await signIn(t, OWNER, "Owner");
  await save(t, maria);
  const { code } = (await t.json("skills", { cookie: maria })).mine;
  await verify(t, code);
  const thank = (cookie, text) => t.call("skill-thanks", { method: "POST", cookie, body: { code, text } });

  assert.equal((await thank(jo, "Great help")).status, 403);
  await t.call("skill-request", { method: "POST", cookie: jo, body: { code, message: "Hi" } });
  assert.equal((await thank(jo, " ")).status, 400);
  assert.equal((await thank(maria, "Me")).status, 400);
  assert.equal((await thank(jo, "Great help")).status, 200);
  assert.equal((await thank(jo, "Really great help")).status, 200);
  let [l] = (await t.json("skills", { cookie: ownerMember })).items;
  assert.deepEqual(l.thanks.map((x) => [x.by, x.text]), [["Jo Reyes", "Really great help"]]);
  assert.equal(JSON.stringify(l).includes("example.invalid"), false);
  assert.equal(bell(t, "va@example.invalid").filter((n) => n.text.includes("thank")).length, 2);
  assert.equal((await t.json("skills", { cookie: maria })).mine.thanks.length, 1);

  assert.equal((await t.call("skill-thanks-delete", { method: "POST", cookie: jo, body: { code, id: l.thanks[0].id } })).status, 403);
  assert.equal((await t.call("skill-thanks-delete", { method: "POST", cookie: ownerMember, body: { code, id: l.thanks[0].id } })).status, 200);
  [l] = (await t.json("skills", { cookie: jo })).items;
  assert.deepEqual(l.thanks, []);
});
