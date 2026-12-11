import test from "node:test";
import assert from "node:assert/strict";
import { createProjectActions } from "../api/_projects.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const OWNER = "owner@example.invalid";
const make = (opts) => setup([(d) => createProjectActions({ ...d, ownerEmail: OWNER })], opts);
const owner = (t, action, body) => t.call(action, { method: "POST", auth: "owner-secret", body });
const create = async (t, name, leads = []) => (await owner(t, "project-create", { name, leads })).json();
const as = (t, cookie, action, body) => t.call(action, { method: "POST", cookie, body });
const view = (t, cookie, id) => t.json("project", { cookie, query: `&id=${id}` });

test("only the owner creates projects; members list them without leads", async () => {
  const t = make();
  const c = await signIn(t);
  assert.equal((await as(t, c, "project-create", { name: "x", leads: [] })).status, 401);
  assert.equal((await owner(t, "project-create", { name: " ", leads: [] })).status, 400);
  assert.equal((await t.call("projects")).status, 401);

  const { id } = await create(t, "Sojourn", ["Lead@Example.invalid"]);
  await create(t, "F Works");
  const list = await t.json("projects", { cookie: c });
  assert.deepEqual(list.items.map((p) => p.name), ["F Works", "Sojourn"]);
  assert.equal(list.items[1].status, "prototype");
  assert.equal(list.items[1].openRoles, 0);
  const one = await view(t, c, id);
  assert.equal(one.project.name, "Sojourn");
  assert.equal(one.isLead, false);
  for (const body of [list, one]) assert.equal(JSON.stringify(body).includes("lead@example.invalid"), false);
  assert.equal((await t.call("project", { cookie: c, query: "&id=nope" })).status, 404);
});

test("adding leads emails each new lead once", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["a@example.invalid", "b@example.invalid"]);
  assert.deepEqual(t.mail.map((m) => [m.to, m.subject]), [
    ["a@example.invalid", "You lead Sojourn on Light Dunes"],
    ["b@example.invalid", "You lead Sojourn on Light Dunes"],
  ]);
  assert.equal((await owner(t, "project-leads", { id, leads: ["A@example.invalid", "c@example.invalid"] })).status, 200);
  assert.deepEqual(t.mail.slice(2).map((m) => m.to), ["c@example.invalid"]);
  const four = ["a", "b", "c", "d"].map((x) => `${x}@example.invalid`);
  assert.equal((await owner(t, "project-leads", { id, leads: four })).status, 400);
  assert.equal((await owner(t, "project-leads", { id, leads: ["not-an-email"] })).status, 400);
  assert.equal((await owner(t, "project-create", { name: "X", leads: ["nope"] })).status, 400);
});

test("deleting a project removes every key", async () => {
  const t = make();
  const c = await signIn(t);
  const { id } = await create(t, "Sojourn");
  const key = `community:v1:project:${id}`;
  const p = JSON.parse(t.store.kv.get(key));
  p.roles = [{ id: "r1", title: "Security", detail: "", skills: [], at: 1 }];
  t.store.kv.set(key, JSON.stringify(p));
  t.store.kv.set(`community:v1:projhelp:${id}:r1`, new Set(["va@example.invalid"]));

  assert.equal((await owner(t, "project-delete", { id })).status, 200);
  assert.equal([...t.store.kv.keys()].some((k) => k.includes(`project:${id}`) || k.includes(`projhelp:${id}`)), false);
  assert.deepEqual((await t.json("projects", { cookie: c })).items, []);
  assert.deepEqual((await t.json("projects-admin", { auth: "owner-secret" })).items, []);
});

test("the admin view shows leads; members can't open it", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["a@example.invalid"]);
  const c = await signIn(t);
  assert.equal((await t.call("projects-admin", { cookie: c })).status, 401);
  const [p] = (await t.json("projects-admin", { auth: "owner-secret" })).items;
  assert.equal(p.id, id);
  assert.deepEqual(p.leads, ["a@example.invalid"]);
});

const link = { label: "Demo", url: "https://sojourn.example.invalid" };
const edit = (over = {}) => ({ pitch: "A welcome buddy.", detail: "Longer.", status: "testing", links: [link], team: [{ name: "Maria C.", role: "Design", lead: true }], ...over });

test("a lead edits their own project and roles; others cannot", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["Maria@Example.invalid"]);
  const { id: other } = await create(t, "F Works", ["fw@example.invalid"]);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const fw = await signIn(t, "fw@example.invalid", "F Lead");

  assert.equal((await as(t, maria, "project-save", { id, ...edit() })).status, 200);
  const seen = await view(t, maria, id);
  assert.equal(seen.isLead, true);
  assert.deepEqual([seen.project.status, seen.project.links, seen.project.team[0].lead], ["testing", [link], true]);

  const { roleId } = await (await as(t, maria, "role-save", { id, role: { title: "Security review", detail: "Weak spots.", skills: ["Security", "Web", ""] } })).json();
  assert.deepEqual((await view(t, jo, id)).project.roles[0].skills, ["Security", "Web"]);
  await as(t, maria, "role-save", { id, role: { id: roleId, title: "Security plan", detail: "", skills: [] } });
  assert.equal((await view(t, jo, id)).project.roles[0].title, "Security plan");
  assert.equal((await as(t, maria, "role-save", { id, role: { title: " " } })).status, 400);
  assert.equal((await as(t, maria, "role-save", { id, role: { id: "nope", title: "x" } })).status, 404);

  const res = await as(t, jo, "project-save", { id, ...edit() });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "Only this project's leads can do that.");
  assert.equal((await as(t, fw, "role-save", { id, role: { title: "x" } })).status, 403);
  assert.equal((await as(t, maria, "project-save", { id: other, ...edit() })).status, 403);
  assert.equal((await t.call("project-save", { method: "POST", body: { id, ...edit() } })).status, 401);
});

test("the owner's member account acts as lead everywhere", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["a@example.invalid"]);
  const me = await signIn(t, OWNER, "Owner");
  assert.equal((await as(t, me, "role-save", { id, role: { title: "Branding" } })).status, 200);
  assert.equal((await view(t, me, id)).isLead, true);
});

test("removing a lead takes their rights away", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["maria@example.invalid"]);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { roleId } = await (await as(t, maria, "role-save", { id, role: { title: "Branding" } })).json();
  await as(t, jo, "project-offer", { id, roleId });
  assert.equal((await view(t, maria, id)).project.roles[0].offers[0].email, "jo@example.invalid");
  await owner(t, "project-leads", { id, leads: ["b@example.invalid"] });
  assert.equal((await as(t, maria, "project-save", { id, ...edit() })).status, 403);
  const seen = await view(t, maria, id);
  assert.equal(seen.isLead, false);
  assert.equal(JSON.stringify(seen).includes("offers"), false);
});

test("unsafe links and oversize bodies are refused", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["maria@example.invalid"]);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  for (const url of ["javascript:alert(1)", "http://x.invalid", "not a url"]) {
    assert.equal((await as(t, maria, "project-save", { id, ...edit({ links: [{ label: "x", url }] }) })).status, 400, url);
  }
  assert.equal((await as(t, maria, "project-save", { id, ...edit({ links: Array(6).fill(link) }) })).status, 400);
  assert.equal((await as(t, maria, "project-save", { id, ...edit({ status: "done" }) })).status, 400);
  assert.equal((await as(t, maria, "project-save", { id, ...edit({ team: Array(13).fill({ name: "A", role: "B" }) }) })).status, 400);
  assert.equal((await view(t, maria, id)).project.status, "prototype");

  for (let i = 0; i < 10; i++) await as(t, maria, "role-save", { id, role: { title: `Role ${i}` } });
  assert.equal((await as(t, maria, "role-save", { id, role: { title: "Eleventh" } })).status, 400);

  const big = await t.call("project-save", { method: "POST", cookie: maria, body: { id, pad: "x".repeat(10_001) } });
  assert.equal(big.status, 413);
});

test("closing a role forgets who offered; leads still see it closed", async () => {
  const t = make();
  const { id } = await create(t, "Sojourn", ["maria@example.invalid"]);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const { roleId } = await (await as(t, maria, "role-save", { id, role: { title: "Branding" } })).json();
  t.store.kv.set(`community:v1:projhelp:${id}:${roleId}`, new Set(["jo@example.invalid"]));
  assert.equal((await view(t, maria, id)).project.roles[0].offers[0].name, "Jo Reyes");

  assert.equal((await as(t, maria, "role-close", { id, roleId })).status, 200);
  assert.equal(t.store.kv.has(`community:v1:projhelp:${id}:${roleId}`), false);
  assert.deepEqual((await view(t, jo, id)).project.roles, []);
  const [closed] = (await view(t, maria, id)).project.roles;
  assert.deepEqual([closed.closed, closed.offers], [true, []]);
  assert.equal((await as(t, maria, "role-save", { id, role: { id: roleId, title: "Again" } })).status, 404);
  assert.equal((await as(t, jo, "role-close", { id, roleId })).status, 403);
});

async function withRole(t, leads = ["a@example.invalid", "b@example.invalid"]) {
  const { id } = await create(t, "Sojourn", leads);
  const lead = await signIn(t, leads[0], "Lead A");
  const { roleId } = await (await as(t, lead, "role-save", { id, role: { title: "Branding" } })).json();
  t.mail.length = 0;
  return { id, roleId, lead };
}

test("a member offers and withdraws; leads see who, members see how many", async () => {
  const t = make();
  const { id, roleId, lead } = await withRole(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  t.mail.length = 0;
  assert.deepEqual(await (await as(t, jo, "project-offer", { id, roleId })).json(), { mine: true });
  assert.deepEqual(t.mail.map((m) => [m.to, m.subject]), [
    ["a@example.invalid", "Offer to help: Branding (Sojourn)"],
    ["b@example.invalid", "Offer to help: Branding (Sojourn)"],
  ]);
  assert.ok(t.mail[0].html.includes("jo@example.invalid") && t.mail[0].html.includes(`/workspace/projects/${id}`));

  const seen = await view(t, jo, id);
  assert.deepEqual([seen.project.roles[0].helpers, seen.project.roles[0].mine], [1, true]);
  assert.equal(JSON.stringify(seen).includes("example.invalid"), false);
  assert.equal((await view(t, lead, id)).project.roles[0].offers[0].name, "Jo Reyes");

  assert.deepEqual(await (await as(t, jo, "project-offer", { id, roleId })).json(), { mine: false });
  assert.equal(t.mail.length, 2);
  assert.equal((await view(t, jo, id)).project.roles[0].helpers, 0);
});

test("project offers are rate limited; withdrawing is not", async () => {
  let ok = true;
  const t = make({ limit: async (name) => name !== "community-project-offer" || ok });
  const { id, roleId } = await withRole(t);
  const c = await signIn(t, "jo@example.invalid", "Jo Reyes");
  await as(t, c, "project-offer", { id, roleId });
  ok = false;
  const sent = t.mail.length;
  assert.deepEqual(await (await as(t, c, "project-offer", { id, roleId })).json(), { mine: false });
  const res = await as(t, c, "project-offer", { id, roleId });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, "You've offered a lot today. Try again tomorrow.");
  assert.equal(t.mail.length, sent);
});

test("offers on closed, unknown or deleted targets are refused", async () => {
  const t = make();
  const { id, roleId, lead } = await withRole(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  t.mail.length = 0;
  assert.equal((await as(t, jo, "project-offer", { id, roleId: "nope" })).status, 404);
  await as(t, lead, "role-close", { id, roleId });
  assert.equal((await as(t, jo, "project-offer", { id, roleId })).status, 404);
  const { roleId: r2 } = await (await as(t, lead, "role-save", { id, role: { title: "Legal" } })).json();
  await owner(t, "project-delete", { id });
  assert.equal((await as(t, jo, "project-offer", { id, roleId: r2 })).status, 404);
  assert.equal(t.mail.length, 0);
  assert.equal((await t.call("project-offer", { method: "POST", body: { id, roleId } })).status, 401);
});

test("HTML in a helper's name is escaped in the email", async () => {
  const t = make();
  const { id, roleId } = await withRole(t, ["a@example.invalid"]);
  const c = await signIn(t, "jo@example.invalid", "<b>Jo</b>");
  t.mail.length = 0;
  await as(t, c, "project-offer", { id, roleId });
  assert.ok(t.mail[0].html.includes("&#60;b&#62;"));
  assert.equal(t.mail[0].html.includes("<b>Jo"), false);
});

test("a lead save racing the owner never restores removed leads or a deleted project", async () => {
  let between = null;
  const t = setup([(d) => createProjectActions({
    ...d, ownerEmail: OWNER,
    redis: async (cmds) => {
      const out = await d.redis(cmds);
      // Right after the lead's first read of the project, let the owner act.
      if (between && cmds.length === 1 && cmds[0][0] === "GET" && String(cmds[0][1]).includes(":project:")) { const f = between; between = null; await f(); }
      return out;
    },
  })]);
  const { id } = await create(t, "Sojourn", ["maria@example.invalid"]);
  const maria = await signIn(t, "maria@example.invalid", "Maria Santos");

  between = () => owner(t, "project-leads", { id, leads: ["b@example.invalid"] });
  await as(t, maria, "project-save", { id, ...edit() });
  assert.deepEqual(JSON.parse(t.store.kv.get(`community:v1:project:${id}`)).leads, ["b@example.invalid"]);

  const { id: two } = await create(t, "F Works", ["maria@example.invalid"]);
  between = () => owner(t, "project-delete", { id: two });
  await as(t, maria, "role-save", { id: two, role: { title: "Legal" } });
  assert.equal(t.store.kv.has(`community:v1:project:${two}`), false);
});

test("members follow a project; a lead's update rings followers' bells and shows on the page", async () => {
  const t = make();
  const maria = await signIn(t);
  const lead = await signIn(t, OWNER, "Owner");
  const { id } = await create(t, "Sojourn");
  assert.deepEqual(await (await as(t, maria, "project-follow", { id })).json(), { following: true });
  assert.equal((await as(t, maria, "project-update", { id, text: "hi" })).status, 403);
  assert.equal((await as(t, lead, "project-update", { id, text: " " })).status, 400);
  assert.equal((await as(t, lead, "project-update", { id, text: "Beta is out" })).status, 200);
  const one = await view(t, maria, id);
  assert.deepEqual(one.project.updates.map((u) => [u.text, u.by]), [["Beta is out", "Owner"]]);
  assert.deepEqual([one.project.following, one.project.followers], [true, 1]);
  const bell = (t.store.kv.get("community:v1:n:va@example.invalid") ?? []).map((r) => JSON.parse(r).text);
  assert.deepEqual(bell, ["Sojourn posted an update"]);
  assert.deepEqual(await (await as(t, maria, "project-follow", { id })).json(), { following: false });
});

test("the public showcase lists live and testing projects without teams or leads", async () => {
  const t = make();
  const lead = await signIn(t, OWNER, "Owner");
  const { id } = await create(t, "Sojourn", ["lead@example.invalid"]);
  await create(t, "Draft idea");
  await as(t, lead, "project-save", { id, status: "live", pitch: "Welcome buddies", team: [{ name: "Maria C.", role: "Design" }], links: [] });
  const res = await t.call("showcase");
  assert.equal(res.status, 200);
  const { items } = await res.json();
  assert.deepEqual(items.map((p) => [p.name, p.status, p.pitch]), [["Sojourn", "live", "Welcome buddies"]]);
  assert.equal(JSON.stringify(items).includes("Maria"), false);
  assert.equal(JSON.stringify(items).includes("example.invalid"), false);
});
