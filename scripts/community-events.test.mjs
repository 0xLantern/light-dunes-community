import test from "node:test";
import assert from "node:assert/strict";
import { createEventActions } from "../api/_events.ts";
import { setup, signIn } from "./community-test-kit.mjs";
import { K } from "../api/_community.ts";
const bell = (t, email) => (t.store.kv.get(`${K}n:${email}`) ?? []).map((r) => JSON.parse(r));

const OWNER = "owner@example.invalid";
const make = () => setup([(ctx) => createEventActions({ ...ctx, ownerEmail: OWNER })]);
// The test kit's clock starts at 1_800_000_000_000.
const SOON = 1_800_100_000_000;
const LATER = 1_800_200_000_000;
const dinner = { title: "Team dinner", at: LATER, place: "Dubai Marina", detail: "Bring a friend." };

test("only the owner's account posts events; members see upcoming ones, soonest first", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  assert.equal((await t.call("events")).status, 401);
  assert.equal((await t.call("event-add", { method: "POST", cookie: maria, body: dinner })).status, 403);
  assert.equal((await t.json("events", { cookie: maria })).canManage, false);
  assert.equal((await t.json("events", { cookie: owner })).canManage, true);

  await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Demo day", at: SOON, place: "Online", link: "https://example.invalid/meet" } });
  await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Long gone", at: 1_700_000_000_000 } });
  const { items } = await t.json("events", { cookie: maria });
  assert.deepEqual(items.map((e) => e.title), ["Demo day", "Team dinner"]);
  assert.deepEqual([items[0].link, items[1].place, items[1].detail, items[1].going], ["https://example.invalid/meet", "Dubai Marina", "Bring a friend.", []]);
});

test("bad input is refused", async () => {
  const t = make();
  const owner = await signIn(t, OWNER, "Owner");
  for (const bad of [
    { ...dinner, title: "" },
    { ...dinner, at: "tomorrow" },
    { ...dinner, at: undefined },
    { ...dinner, link: "javascript:alert(1)" },
    { ...dinner, link: `https://example.invalid/${"a".repeat(500)}` },
    { ...dinner, title: "x".repeat(121) },
    { ...dinner, detail: "x".repeat(2001) },
  ]) assert.equal((await t.call("event-add", { method: "POST", cookie: owner, body: bad })).status, 400, JSON.stringify(bad).slice(0, 50));
});

test("members say they're going and can take it back; names show, emails never", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: dinner });

  assert.deepEqual(await t.json("event-going", { method: "POST", cookie: maria, body: { id } }), { mine: true, waiting: false });
  await t.json("event-going", { method: "POST", cookie: jo, body: { id } });
  const [e] = (await t.json("events", { cookie: jo })).items;
  assert.deepEqual([e.going.sort(), e.mine], [["Jo Reyes", "Maria Santos"], true]);
  assert.equal(JSON.stringify(e).includes("example.invalid"), false);

  assert.deepEqual(await t.json("event-going", { method: "POST", cookie: jo, body: { id } }), { mine: false, waiting: false });
  assert.deepEqual((await t.json("events", { cookie: maria })).items[0].going, ["Maria Santos"]);
  assert.equal((await t.call("event-going", { method: "POST", cookie: jo, body: { id: "nope" } })).status, 404);
});

test("only the owner deletes, and the RSVP list goes with it", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  await t.call("event-going", { method: "POST", cookie: maria, body: { id } });
  assert.equal((await t.call("event-delete", { method: "POST", cookie: maria, body: { id } })).status, 403);
  assert.equal((await t.call("event-delete", { method: "POST", cookie: owner, body: { id } })).status, 200);
  assert.deepEqual((await t.json("events", { cookie: maria })).items, []);
  assert.equal([...t.store.kv.keys()].some((k) => k.includes("event:") || k.includes("going:")), false);
});

test("a new event rings every member's bell except the poster's", async () => {
  const t = make();
  await signIn(t);
  await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  for (const email of ["va@example.invalid", "jo@example.invalid"]) {
    assert.deepEqual(bell(t, email).map((n) => [n.kind, n.text, n.href]), [["event", "New event: Team dinner", "/workspace/events"]]);
  }
  assert.deepEqual(bell(t, OWNER), []);
});

test("past events are listed newest first with how many went", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Old meetup", at: 1_700_000_000_000 } });
  await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Older", at: 1_600_000_000_000 } });
  await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  await t.call("event-going", { method: "POST", cookie: maria, body: { id } });
  const { items, past } = await t.json("events", { cookie: maria });
  assert.deepEqual(items.map((e) => e.title), ["Team dinner"]);
  assert.deepEqual(past.map((e) => [e.title, e.going]), [["Old meetup", 1], ["Older", 0]]);
  assert.equal(JSON.stringify(past).includes("example.invalid"), false);
});

test("a full event puts newcomers on a waitlist; a freed seat goes to the first waiting", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const kim = await signIn(t, "kim@example.invalid", "Kim Lee");
  const owner = await signIn(t, OWNER, "Owner");
  assert.equal((await t.call("event-add", { method: "POST", cookie: owner, body: { ...dinner, capacity: -1 } })).status, 400);
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: { ...dinner, capacity: 1 } });
  const go = (cookie) => t.json("event-going", { method: "POST", cookie, body: { id } });

  assert.deepEqual(await go(maria), { mine: true, waiting: false });
  assert.deepEqual(await go(jo), { mine: false, waiting: true });
  assert.deepEqual(await go(kim), { mine: false, waiting: true });
  let [e] = (await t.json("events", { cookie: jo })).items;
  assert.deepEqual([e.capacity, e.going, e.waiting, e.mineWaiting], [1, ["Maria Santos"], 2, true]);

  // Kim leaves the waitlist; Maria gives up her seat and Jo gets it.
  assert.deepEqual(await go(kim), { mine: false, waiting: false });
  await go(maria);
  [e] = (await t.json("events", { cookie: jo })).items;
  assert.deepEqual([e.going, e.waiting, e.mine], [["Jo Reyes"], 0, true]);
  assert.deepEqual(bell(t, "jo@example.invalid").filter((n) => n.text.startsWith("You're in")).map((n) => n.text), ["You're in: Team dinner"]);

  // Raising the capacity lets the waitlist in.
  await go(kim);
  await t.call("event-edit", { method: "POST", cookie: owner, body: { id, ...dinner, capacity: 2 } });
  [e] = (await t.json("events", { cookie: kim })).items;
  assert.deepEqual([e.going.sort(), e.waiting], [["Jo Reyes", "Kim Lee"], 0]);
});

test("a weekly event can repeat; members hear about it once", async () => {
  const t = make();
  await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  assert.equal((await t.call("event-add", { method: "POST", cookie: owner, body: { ...dinner, repeat: 13 } })).status, 400);
  await t.json("event-add", { method: "POST", cookie: owner, body: { ...dinner, repeat: 3 } });
  const { items } = await t.json("events", { cookie: owner });
  assert.deepEqual(items.map((e) => e.at), [LATER, LATER + 7 * 86400_000, LATER + 14 * 86400_000]);
  assert.equal(bell(t, "va@example.invalid").length, 1);
});

test("those going get one reminder in the day before; moving the event re-arms it", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  // The clock is near 1_800_000_000_000: one event in 12 hours, one in three days.
  const soon = 1_800_000_000_000 + 12 * 3600_000;
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Lunch", at: soon } });
  const { id: far } = await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Far off", at: soon + 72 * 3600_000 } });
  for (const e of [id, far]) await t.call("event-going", { method: "POST", cookie: maria, body: { id: e } });
  const reminders = (email) => bell(t, email).filter((n) => n.text.startsWith("Reminder")).map((n) => n.text);

  assert.equal((await t.call("event-remind", { method: "POST", body: {} })).status, 401);
  for (let i = 0; i < 2; i++) await t.call("event-remind", { method: "POST", cookie: maria, body: {} });
  await t.call("event-remind", { method: "POST", cookie: jo, body: {} });
  assert.deepEqual(reminders("va@example.invalid"), ["Reminder: Lunch starts within a day"]);
  assert.deepEqual(reminders("jo@example.invalid"), []);

  await t.call("event-edit", { method: "POST", cookie: owner, body: { id, title: "Lunch", at: soon + 3600_000 } });
  await t.call("event-remind", { method: "POST", cookie: maria, body: {} });
  assert.equal(reminders("va@example.invalid").length, 2);

  await t.call("event-delete", { method: "POST", cookie: owner, body: { id } });
  assert.equal([...t.store.kv.keys()].some((k) => k.includes(`reminded:${id}`)), false);
});

test("the owner edits an event in place; RSVPs stay; only those going hear of a new time or place", async () => {
  const t = make();
  const maria = await signIn(t);
  await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  await t.call("event-going", { method: "POST", cookie: maria, body: { id } });
  await t.call("event-going", { method: "POST", cookie: owner, body: { id } });
  const rang = (email) => bell(t, email).filter((n) => n.text.startsWith("Changed")).length;

  // A wording fix is silent.
  await t.call("event-edit", { method: "POST", cookie: owner, body: { id, ...dinner, detail: "Bring two friends." } });
  assert.equal(rang("va@example.invalid"), 0);

  const moved = { id, title: "Team dinner, moved", at: SOON, place: "JLT", link: "", detail: "" };
  assert.equal((await t.call("event-edit", { method: "POST", cookie: maria, body: moved })).status, 403);
  assert.equal((await t.call("event-edit", { method: "POST", cookie: owner, body: { ...moved, title: "" } })).status, 400);
  assert.equal((await t.call("event-edit", { method: "POST", cookie: owner, body: { ...moved, id: "nope" } })).status, 404);
  assert.equal((await t.call("event-edit", { method: "POST", cookie: owner, body: moved })).status, 200);

  const [e] = (await t.json("events", { cookie: maria })).items;
  assert.deepEqual([e.id, e.title, e.at, e.place, e.detail, e.going, e.mine], [id, "Team dinner, moved", SOON, "JLT", "", ["Maria Santos", "Owner"], true]);
  assert.deepEqual(bell(t, "va@example.invalid").filter((n) => n.text.startsWith("Changed")).map((n) => [n.kind, n.text, n.href]),
    [["event", "Changed: Team dinner, moved has a new time or place", "/workspace/events"]]);
  assert.deepEqual([rang("jo@example.invalid"), rang(OWNER)], [0, 0]);
});

test("the owner checks in who came; past events show attendance", async () => {
  const t = make();
  const maria = await signIn(t);
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Old meetup", at: 1_700_000_000_000 } });
  const { id: soon } = await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  await t.call("event-going", { method: "POST", cookie: maria, body: { id } });
  await t.call("event-going", { method: "POST", cookie: maria, body: { id: soon } });
  const [{ people }] = (await t.json("events", { cookie: owner })).past;
  assert.deepEqual(people.map((p) => [p.name, p.came]), [["Maria Santos", false]]);
  const code = people[0].code;
  assert.equal((await t.call("event-checkin", { method: "POST", cookie: maria, body: { id, code } })).status, 403);
  assert.equal((await t.call("event-checkin", { method: "POST", cookie: owner, body: { id: soon, code } })).status, 400);
  assert.equal((await t.call("event-checkin", { method: "POST", cookie: owner, body: { id, code: "nobody00" } })).status, 404);
  assert.deepEqual(await t.json("event-checkin", { method: "POST", cookie: owner, body: { id, code } }), { came: true });
  const [mine] = (await t.json("events", { cookie: maria })).past;
  assert.equal(mine.came, 1);
  assert.equal(mine.people, undefined);
});

test("people who went add up to 12 photos to a past event; only the adder or owner deletes one", async () => {
  const t = make();
  const maria = await signIn(t);
  const jo = await signIn(t, "jo@example.invalid", "Jo Reyes");
  const owner = await signIn(t, OWNER, "Owner");
  const { id } = await t.json("event-add", { method: "POST", cookie: owner, body: { title: "Old meetup", at: 1_700_000_000_000 } });
  const { id: soon } = await t.json("event-add", { method: "POST", cookie: owner, body: dinner });
  await t.call("event-going", { method: "POST", cookie: maria, body: { id } });
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const add = (cookie, body) => t.call("event-photo-add", { method: "POST", cookie, body });
  assert.equal((await add(jo, { id, image })).status, 403);
  assert.equal((await add(maria, { id: soon, image })).status, 400);
  assert.equal((await add(maria, { id, image: "data:text/html;base64,PGI+" })).status, 400);
  const { id: photo } = await (await add(maria, { id, image })).json();
  const [past] = (await t.json("events", { cookie: maria })).past;
  assert.deepEqual(past.photos, [{ id: photo, by: "Maria Santos", mine: true }]);
  assert.equal(past.canAddPhoto, true);
  assert.equal((await t.json("events", { cookie: jo })).past[0].canAddPhoto, false);
  const img = await t.call("event-photo", { cookie: jo, query: `&p=${photo}` });
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal((await t.call("event-photo-delete", { method: "POST", cookie: jo, body: { id, photo } })).status, 403);
  for (let i = 0; i < 11; i++) await add(owner, { id, image });
  assert.equal((await add(owner, { id, image })).status, 400);
  assert.equal((await t.call("event-photo-delete", { method: "POST", cookie: maria, body: { id, photo } })).status, 200);
  assert.equal((await t.json("events", { cookie: maria })).past[0].photos.length, 11);
});
