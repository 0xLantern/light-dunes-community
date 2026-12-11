import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { createPlanActions } from "../api/_plans.ts";
import { createChatActions } from "../api/_chat.ts";
import { extendPro, SUGGESTED } from "../src/community/plans.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createWorkspaceActions, createPlanActions, createChatActions]);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

test("Supporter time extends from today, or from the current end if still active", () => {
  const now = Date.UTC(2026, 10, 26);
  assert.equal(new Date(extendPro(undefined, 12, now)).toISOString().slice(0, 10), "2027-11-26");
  assert.equal(new Date(extendPro(Date.UTC(2027, 0, 10), 12, now)).toISOString().slice(0, 10), "2028-01-10");
});

test("a member reports a donation of any amount; the owner confirms it; they become a Supporter", async () => {
  const t = make();
  const c = await signIn(t);
  let plan = await t.json("plan", { cookie: c });
  assert.equal(plan.supporter, false);
  assert.deepEqual(plan.suggested, [...SUGGESTED]);
  assert.equal((await t.call("plan-request", { method: "POST", cookie: c, body: { amount: 0 } })).status, 400);
  assert.equal((await t.call("plan-request", { method: "POST", cookie: c, body: { amount: 20000 } })).status, 400);
  const req = await t.json("plan-request", { method: "POST", cookie: c, body: { amount: 37.5, note: "Bank transfer, ref 123" } });
  assert.equal((await t.call("plan-request", { method: "POST", cookie: c, body: { amount: 10 } })).status, 409);
  assert.equal((await t.json("plan", { cookie: c })).pending.amount, 37.5);
  assert.equal(t.mail.at(-1).subject, "Donation to confirm: AED 37.5");

  assert.equal((await t.call("plan-requests", { cookie: c })).status, 401);
  assert.equal((await t.json("plan-requests", { auth: "owner-secret" })).items[0].note, "Bank transfer, ref 123");
  await t.call("plan-activate", { method: "POST", auth: "owner-secret", body: { id: req.id } });
  plan = await t.json("plan", { cookie: c });
  assert.equal(plan.supporter, true);
  assert.equal(plan.pending, null);
  assert.match((await t.json("notifications", { cookie: c })).items[0].text, /Thank you/);
  assert.equal((await t.json("profile", { cookie: c })).profile.pro, true);
});

test("payment instructions are set by the owner and shown to members", async () => {
  const t = make();
  const c = await signIn(t);
  assert.equal((await t.call("plan-instructions", { method: "POST", cookie: c, body: { text: "x" } })).status, 401);
  await t.call("plan-instructions", { method: "POST", auth: "owner-secret", body: { text: "Bank transfer in AED" } });
  assert.equal((await t.json("plan", { cookie: c })).instructions, "Bank transfer in AED");
});

test("nothing is locked behind donating: chat images work for every member", async () => {
  const t = make();
  const c = await signIn(t);
  assert.equal((await t.call("chat", { method: "POST", cookie: c, body: { text: "", image: PNG } })).status, 200);
});
