import test from "node:test";
import assert from "node:assert/strict";
import { createLearningActions, dripTick, reportTick } from "../api/_learning.ts";
import { createTeamActions } from "../api/_teams.ts";
import { createWorkshopActions } from "../api/_workshops.ts";
import { createCoursesActions } from "../api/_courses.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createLearningActions, createTeamActions, createWorkshopActions, createCoursesActions, createWorkspaceActions]);
const owner = { auth: "owner-secret" };
const post = (t, action, body, extra = {}) => t.call(action, { method: "POST", body, ...extra });
const course = (slug, lessons = ["a"]) => ({ slug, title: `Course ${slug}`, summary: "Short.", audience: "everyone", level: "beginner", minutes: 10, published: true,
  lessons: lessons.map((id) => ({ id, title: `Lesson ${id}`, body: "Hello." })) });
const done = (t, cookie, slug, lesson = "a") => post(t, "lesson-done", { slug, lesson }, { cookie });
const DAY = 86_400_000;

test("reviews: only finishers, once each, shown after approval, and the rating reaches the share preview", async () => {
  const t = make();
  await post(t, "course-save", course("one"), owner);
  const maria = await signIn(t);
  assert.equal((await post(t, "course-review", { slug: "one", rating: 5, text: "Great" }, { cookie: maria })).status, 403);
  await done(t, maria, "one");
  assert.equal((await t.json("reviews", { cookie: maria, query: "&slug=one" })).canReview, true);
  assert.equal((await post(t, "course-review", { slug: "one", rating: 4, text: "Clear and useful" }, { cookie: maria })).status, 200);
  assert.equal((await post(t, "course-review", { slug: "one", rating: 4 }, { cookie: maria })).status, 409);
  assert.deepEqual((await t.json("reviews", { query: "&slug=one" })).items, [], "hidden until approved");
  const [rev] = (await t.json("course-reviews", owner)).items;
  await post(t, "course-review-moderate", { slug: "one", id: rev.id, approve: true }, owner);
  const pub = await t.json("reviews", { query: "&slug=one" });
  assert.deepEqual([pub.items[0].text, pub.average], ["Clear and useful", 4]);
  assert.match(await (await t.call("share", { query: "&path=/courses/one" })).text(), /★ 4\.0 from 1 review/);
});

test("learning paths list published courses and give one certificate when all are finished", async () => {
  const t = make();
  await post(t, "course-save", course("one"), owner);
  await post(t, "course-save", course("two"), owner);
  assert.equal((await post(t, "paths-save", { paths: [] })).status, 401);
  await post(t, "paths-save", { paths: [{ slug: "admin-track", title: "AI for church admins", summary: "Two steps.", courses: ["one", "two", "missing"] }] }, owner);
  const [p] = (await t.json("paths")).items;
  assert.deepEqual(p.courses.map((c) => c.slug), ["one", "two"]);
  const maria = await signIn(t);
  await done(t, maria, "one");
  assert.equal((await post(t, "path-cert", { slug: "admin-track" }, { cookie: maria })).status, 403);
  await done(t, maria, "two");
  const view = await t.json("path", { cookie: maria, query: "&slug=admin-track" });
  assert.deepEqual(view.courses.map((c) => c.finished), [true, true]);
  const { cert } = await (await post(t, "path-cert", { slug: "admin-track" }, { cookie: maria })).json();
  assert.equal((await (await post(t, "path-cert", { slug: "admin-track" }, { cookie: maria })).json()).cert, cert, "one certificate");
  const c = await t.json("certificate", { query: `&id=${cert}` });
  assert.deepEqual([c.course, c.kind], ["AI for church admins", "path"]);
});

test("a stalled course gets one nudge 5 days later; finishing stops it", async () => {
  const t = make();
  await post(t, "course-save", course("one", ["a", "b"]), owner);
  await post(t, "course-save", course("two", ["a", "b"]), owner);
  const maria = await signIn(t);
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  await done(t, maria, "one");
  await done(t, sam, "two");
  await done(t, sam, "two", "b");
  let clock = 1_800_000_000_000 + DAY;
  const deps = { redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock };
  assert.equal(await dripTick(deps, "https://x.invalid"), 0, "not yet");
  clock += 5 * DAY;
  assert.equal(await dripTick(deps, "https://x.invalid"), 1, "only the unfinished one");
  assert.equal(t.mail.at(-1).to, "va@example.invalid");
  assert.match(t.mail.at(-1).html, /\/courses\/one\/b/);
  await done(t, maria, "one", "a");
  clock += 6 * DAY;
  assert.equal(await dripTick(deps, "https://x.invalid"), 0, "once per course");
});

test("gift a course to a friend with the member's referral code", async () => {
  const t = make();
  await post(t, "course-save", course("one"), owner);
  const maria = await signIn(t);
  const { code } = (await t.json("profile", { cookie: maria })).profile;
  assert.equal((await post(t, "course-gift", { slug: "one", email: "friend@example.invalid" })).status, 401);
  assert.equal((await post(t, "course-gift", { slug: "one", email: "va@example.invalid" }, { cookie: maria })).status, 400);
  assert.equal((await post(t, "course-gift", { slug: "one", email: "friend@example.invalid", name: "Ana" }, { cookie: maria })).status, 200);
  const mail = t.mail.at(-1);
  assert.equal(mail.to, "friend@example.invalid");
  assert.match(mail.subject, /Maria Santos/);
  assert.match(mail.html, new RegExp(`/courses/one\\?ref=${code}`));
});

test("team leaders see everyone's progress, certificates and workshops", async () => {
  const t = make();
  await post(t, "course-save", course("one", ["a", "b"]), owner);
  const ruth = await signIn(t, "ruth@example.invalid", "Ruth Ade");
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  const { code } = await (await post(t, "team-create", { slug: "one", name: "Admin team" }, { cookie: ruth })).json();
  await post(t, "team-join", { code }, { cookie: sam });
  await done(t, sam, "one");
  const d = await t.json("team-dashboard", { cookie: ruth });
  assert.deepEqual(d.teams.map((x) => [x.name, x.size]), [["Admin team", 2]]);
  const samRow = d.people.find((p) => p.name === "Sam Lee");
  assert.deepEqual([samRow.progress[0].done, samRow.progress[0].total, samRow.workshops], [1, 2, []]);
  assert.deepEqual((await t.json("team-dashboard", { cookie: sam })).teams, [], "members who don't lead see nothing");
});

test("quiz report, badges for members, Arabic course text and the certificate preview", async () => {
  const t = make();
  assert.equal((await post(t, "course-save", { ...course("quiz"), titleAr: "دورة الاختبار", summaryAr: "ملخص قصير", lessons: [{ id: "q", title: "Quiz", body: "x",
    quiz: [{ q: "Two?", options: ["1", "2"], answer: 1 }, { q: "Three?", options: ["3", "4"], answer: 0 }] }] }, owner)).status, 200);
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  const dina = await signIn(t, "dina@example.invalid", "Dina K");
  assert.equal((await (await post(t, "lesson-done", { slug: "quiz", lesson: "q", answers: [0, 0] }, { cookie: sam })).json()).passed, false);
  const ok = await (await post(t, "lesson-done", { slug: "quiz", lesson: "q", answers: [1, 0] }, { cookie: sam })).json();
  assert.equal(ok.passed, true);

  assert.equal((await t.call("quiz-report", { query: "&slug=quiz" })).status, 401);
  const rep = await t.json("quiz-report", { ...owner, query: "&slug=quiz" });
  assert.deepEqual(rep.items.map((x) => [x.lesson, x.q, x.tries, x.misses]), [["q", "Two?", 2, 1], ["q", "Three?", 2, 0]]);

  const { code } = (await t.json("profile", { cookie: sam })).profile;
  assert.equal((await t.call("member-badges", { query: `&code=${code}` })).status, 401, "workspace only");
  assert.deepEqual((await t.json("member-badges", { cookie: dina, query: `&code=${code}` })).items, [{ slug: "quiz", title: "Course quiz", kind: "course" }]);

  const [card] = (await t.json("courses")).items;
  assert.deepEqual([card.titleAr, card.summaryAr], ["دورة الاختبار", "ملخص قصير"]);
  assert.equal((await t.json("course", { query: "&slug=quiz" })).titleAr, "دورة الاختبار");

  const preview = await (await t.call("share", { query: `&path=/certificate/${ok.cert}` })).text();
  assert.match(preview, /Sam Lee completed/);
  assert.match(preview, /Course quiz/);
});

test("the owner's monthly report: nothing the first time, then once per month", async () => {
  const t = make();
  await post(t, "course-save", course("one"), owner);
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  await done(t, sam, "one");
  let clock = Date.UTC(2027, 0, 20);
  const deps = { redis: t.store.redis, send: async (to, subject, html) => { t.mail.push({ to, subject, html }); return true; }, now: () => clock };
  assert.equal(await reportTick(deps, "https://x.invalid", "owner@example.invalid"), false, "first run only records the month");
  assert.equal(await reportTick(deps, "https://x.invalid", "owner@example.invalid"), false);
  clock = Date.UTC(2027, 1, 1, 6);
  assert.equal(await reportTick(deps, "https://x.invalid", "owner@example.invalid"), true);
  assert.equal(t.mail.at(-1).to, "owner@example.invalid");
  assert.match(t.mail.at(-1).subject, /January 2027/);
  assert.match(t.mail.at(-1).html, /Course completions: 1/);
  assert.equal(await reportTick(deps, "https://x.invalid", "owner@example.invalid"), false, "once a month");
  assert.equal(await reportTick(deps, "https://x.invalid", ""), false, "no owner email, no report");
});

test("quiz explanations show only for wrong answers; Arabic lesson text and team certificates", async () => {
  const t = make();
  await post(t, "course-save", { ...course("q2", []), lessons: [{ id: "a", title: "Quiz", body: "x", bodyAr: "نص الدرس",
    quiz: [{ q: "Two?", options: ["1", "2"], answer: 1, why: "One plus one is two." }, { q: "Three?", options: ["3", "4"], answer: 0, why: "Count them." }] }] }, owner);
  const ruth = await signIn(t, "ruth@example.invalid", "Ruth Ade");
  const sam = await signIn(t, "sam@example.invalid", "Sam Lee");
  assert.equal((await t.json("course", { cookie: ruth, query: "&slug=q2" })).lessons[0].bodyAr, "نص الدرس");
  const miss = await (await post(t, "lesson-done", { slug: "q2", lesson: "a", answers: [0, 0] }, { cookie: ruth })).json();
  assert.deepEqual(miss.why, ["One plus one is two.", null], "no hint for the question answered right");

  const { id, code } = await (await post(t, "team-create", { slug: "q2", name: "Office team" }, { cookie: ruth })).json();
  await post(t, "team-join", { code }, { cookie: sam });
  await post(t, "lesson-done", { slug: "q2", lesson: "a", answers: [1, 0] }, { cookie: ruth });
  assert.equal((await t.json("team", { cookie: ruth, query: `&id=${id}` })).cert, null, "not until everyone finishes");
  await post(t, "lesson-done", { slug: "q2", lesson: "a", answers: [1, 0] }, { cookie: sam });
  const view = await t.json("team", { cookie: sam, query: `&id=${id}` });
  assert.match(view.cert, /^[0-9a-f]{16}$/);
  const cert = await t.json("certificate", { query: `&id=${view.cert}` });
  assert.deepEqual([cert.name, cert.course, cert.kind], ["Office team", "Course q2", "team"]);
  assert.equal((await t.json("team", { cookie: ruth, query: `&id=${id}` })).cert, view.cert, "one certificate per team");
});
