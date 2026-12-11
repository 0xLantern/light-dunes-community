import test from "node:test";
import assert from "node:assert/strict";
import { createTeamActions, teamTick } from "../api/_teams.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createTeamActions, createCoursesActions, createWorkspaceActions]);
const as = (t, cookie, action, body) => t.call(action, { method: "POST", cookie, body });

test("a leader invites a team into a course and sees each member's progress", async () => {
  const t = make();
  await t.call("course-save", { method: "POST", auth: "owner-secret", body: {
    slug: "ai-for-teams", title: "AI tools for small teams", published: true,
    lessons: [{ id: "a", title: "One", body: "x" }, { id: "b", title: "Two", body: "y" }],
  } });
  const ruth = await signIn(t, "ruth@example.invalid", "Ruth Ade");
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  const stranger = await signIn(t, "x@example.invalid", "Stranger");

  assert.equal((await as(t, ruth, "team-create", { slug: "nope", name: "Admin team" })).status, 404);
  const { id, code } = await (await as(t, ruth, "team-create", { slug: "ai-for-teams", name: "Grace Hall admin team" })).json();
  assert.equal((await as(t, sam, "team-join", { code: "zzzz" })).status, 404);
  assert.deepEqual(await (await as(t, sam, "team-join", { code })).json(), { id, slug: "ai-for-teams" });
  await as(t, sam, "lesson-done", { slug: "ai-for-teams", lesson: "a" });

  const view = await t.json("team", { cookie: ruth, query: `&id=${id}` });
  assert.equal(view.code, code);
  assert.deepEqual(view.members.map((m) => [m.name, m.done, m.total]), [["Ruth Ade", 0, 2], ["Sam Lee", 1, 2]]);
  const samView = await t.json("team", { cookie: sam, query: `&id=${id}` });
  assert.equal(samView.members, undefined, "only the leader sees progress");
  assert.equal(samView.code, undefined);
  assert.equal((await t.call("team", { cookie: stranger, query: `&id=${id}` })).status, 404);

  assert.deepEqual((await t.json("teams", { cookie: sam })).items.map((x) => [x.name, x.leader]), [["Grace Hall admin team", false]]);
  assert.deepEqual((await t.json("my-courses", { cookie: sam })).items.map((c) => c.slug), ["ai-for-teams"]);
  const bell = await t.json("notifications", { cookie: ruth });
  assert.equal(bell.items.some((n) => /Sam Lee joined/.test(n.text)), true);
});

test("bulk invite emails the link, the leader sees who joined, and one nudge after 7 days", async () => {
  const t = make();
  await t.call("course-save", { method: "POST", auth: "owner-secret", body: { slug: "ai-for-teams", title: "AI tools for small teams", published: true, lessons: [{ id: "a", title: "One", body: "x" }] } });
  const ruth = await signIn(t, "ruth@example.invalid", "Ruth Ade");
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  const { id, code } = await (await as(t, ruth, "team-create", { slug: "ai-for-teams", name: "Admin team" })).json();
  assert.equal((await as(t, sam, "team-invite", { id, emails: "dina@example.invalid" })).status, 404, "only the leader invites");
  const r = await (await as(t, ruth, "team-invite", { id, emails: "sam@example.invalid, dina@example.invalid\nbad, ruth@example.invalid" })).json();
  assert.equal(r.sent, 2, "skips a bad address and people already in the team");
  assert.match(t.mail.at(-1).html, new RegExp(`/courses/ai-for-teams\\?team=${code}`));
  await as(t, sam, "team-join", { code });
  const view = await t.json("team", { cookie: ruth, query: `&id=${id}` });
  assert.deepEqual(view.invites.map((x) => [x.email, x.joined]), [["sam@example.invalid", true], ["dina@example.invalid", false]]);

  let clock = 1_800_000_000_000 + 6 * 86_400_000;
  const deps = { redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock };
  assert.equal(await teamTick(deps, "https://x.invalid"), 0);
  clock += 2 * 86_400_000;
  assert.equal(await teamTick(deps, "https://x.invalid"), 1);
  assert.equal(t.mail.at(-1).to, "dina@example.invalid");
  assert.equal(await teamTick(deps, "https://x.invalid"), 0, "once");
});
