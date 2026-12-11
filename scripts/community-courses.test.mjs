import test from "node:test";
import assert from "node:assert/strict";
import { createCoursesActions } from "../api/_courses.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";
import { setup, signIn } from "./community-test-kit.mjs";

const make = () => setup([createCoursesActions, createWorkspaceActions]);
const owner = { auth: "owner-secret" };
const as = (t, cookie, action, body) => t.call(action, { method: "POST", cookie, body });
const save = (t, course) => t.call("course-save", { method: "POST", ...owner, body: course });

const COURSE = {
  slug: "ai-for-teams", title: "AI tools for small teams", summary: "Three short lessons on using AI at work.",
  audience: "nonprofits", level: "beginner", minutes: 30, published: false,
  lessons: [
    { id: "welcome", title: "Welcome", body: "What this course covers.", video: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
    { id: "tools", title: "Picking a tool", body: "Compare three tools.", worksheet: "https://example.invalid/sheet.pdf",
      quiz: [{ q: "Which is safest for donor data?", options: ["Any free tool", "A tool with a data agreement"], answer: 1 }] },
    { id: "wrap", title: "Wrap up", body: "Next steps." },
  ],
};

test("the owner saves courses; only published ones are public, and later lessons need sign-in", async () => {
  const t = make();
  const maria = await signIn(t);
  assert.equal((await as(t, maria, "course-save", COURSE)).status, 401);
  assert.equal((await save(t, { ...COURSE, slug: "Bad Slug" })).status, 400);
  assert.equal((await save(t, { ...COURSE, lessons: [{ ...COURSE.lessons[0], video: "https://evil.example/v" }] })).status, 400);
  assert.equal((await save(t, COURSE)).status, 200);
  assert.deepEqual((await t.json("courses")).items, []);
  assert.equal((await t.call("course", { query: "&slug=ai-for-teams" })).status, 404);

  await save(t, { ...COURSE, published: true });
  const [card] = (await t.json("courses")).items;
  assert.deepEqual([card.slug, card.lessons, card.audience], ["ai-for-teams", 3, "nonprofits"]);

  const open = await t.json("course", { query: "&slug=ai-for-teams" });
  assert.equal(open.lessons[0].body, "What this course covers.");
  assert.equal(open.lessons[0].video, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  assert.equal(open.lessons[1].locked, true);
  assert.equal(open.lessons[1].body, undefined);
  const signedIn = await t.json("course", { cookie: maria, query: "&slug=ai-for-teams" });
  assert.equal(signedIn.lessons[1].body, "Compare three tools.");
  assert.equal(signedIn.lessons[1].quiz[0].options.length, 2);
  assert.equal(JSON.stringify(signedIn).includes('"answer"'), false, "quiz answers stay on the server");
});

test("progress, quizzes, certificate and course numbers", async () => {
  const t = make();
  await save(t, { ...COURSE, published: true });
  const maria = await signIn(t);
  const done = (lesson, answers) => as(t, maria, "lesson-done", { slug: "ai-for-teams", lesson, answers });

  assert.deepEqual(await (await done("welcome")).json(), { passed: true, done: ["welcome"], cert: null });
  const wrong = await (await done("tools", [0])).json();
  assert.deepEqual([wrong.passed, wrong.correct], [false, [false]]);
  assert.deepEqual((await (await done("tools", [1])).json()).done, ["welcome", "tools"]);
  const last = await (await done("wrap")).json();
  assert.equal(typeof last.cert, "string");

  const cert = await t.json("certificate", { query: `&id=${last.cert}` });
  assert.deepEqual([cert.name, cert.course], ["Maria Santos", "AI tools for small teams"]);
  const [mine] = (await t.json("my-courses", { cookie: maria })).items;
  assert.deepEqual([mine.done, mine.total, mine.cert], [3, 3, last.cert]);
  const bell = await t.json("notifications", { cookie: maria });
  assert.equal(bell.items.some((n) => /finished/i.test(n.text)), true);

  const [stats] = (await t.json("course-stats", owner)).items;
  assert.deepEqual([stats.started, stats.finished], [1, 1]);
});

test("lesson questions reuse the lesson Q&A, and sign-in returns to the course", async () => {
  const t = make();
  await save(t, { ...COURSE, published: true });
  const maria = await signIn(t);
  assert.equal((await as(t, maria, "ask", { lesson: "ai-for-teams/nope", text: "Is this the right lesson?" })).status, 404);
  assert.equal((await as(t, maria, "ask", { lesson: "ai-for-teams/tools", text: "Which tool do you use yourself?" })).status, 200);
  const { questions } = await t.json("pending", owner);
  assert.equal(questions[0].lesson, "ai-for-teams/tools");
  await t.call("answer", { method: "POST", ...owner, body: { id: questions[0].id, answer: "I use two." } });
  const shown = await t.json("questions", { query: "&lesson=ai-for-teams/tools" });
  assert.equal(shown.questions[0].answer, "I use two.");

  await t.call("signin", { method: "POST", body: { email: "jo@example.invalid", name: "Jo", next: "/courses/ai-for-teams/tools" } });
  const link = /href="([^"]+)"/.exec(t.mail.at(-1).html)[1].replace(/&#38;/g, "&");
  const res = await t.call("verify", { query: `&t=${new URL(link).searchParams.get("t")}` });
  assert.equal(res.headers.get("location"), "/courses/ai-for-teams/tools");
});
