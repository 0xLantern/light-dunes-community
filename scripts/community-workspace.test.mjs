import test from "node:test";
import assert from "node:assert/strict";
import { createCommunityHandler, K } from "../api/_community.ts";
import { createWorkspaceActions } from "../api/_workspace.ts";

const ORIGIN = "https://community.example.invalid";
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function fakeRedis() {
  const kv = new Map();
  const list = (key) => kv.get(key) ?? [];
  const run = (c) => {
    const [op, key, ...a] = c;
    switch (op) {
      case "GET": return kv.get(key) ?? null;
      case "SET": kv.set(key, String(a[0])); return "OK";
      case "DEL": return kv.delete(key) ? 1 : 0;
      case "SADD": { const s = kv.get(key) ?? new Set(); s.add(a[0]); kv.set(key, s); return 1; }
      case "SREM": { const s = kv.get(key); return s?.delete(a[0]) ? 1 : 0; }
      case "SMEMBERS": return [...(kv.get(key) ?? [])];
      case "RPUSH": { const l = list(key); l.push(a[0]); kv.set(key, l); return l.length; }
      case "LPUSH": { const l = list(key); l.unshift(a[0]); kv.set(key, l); return l.length; }
      case "LTRIM": kv.set(key, list(key).slice(a[0], a[1] + 1)); return "OK";
      case "LREM": { const l = list(key); const n = l.filter((x) => x === a[1]).length; kv.set(key, l.filter((x) => x !== a[1])); return n; }
      case "LRANGE": return list(key).slice(a[0], a[1] === -1 ? undefined : a[1] + 1);
      default: throw new Error(`fake redis: ${op}`);
    }
  };
  return { kv, redis: async (cmds) => cmds.map(run) };
}

function setup() {
  const store = fakeRedis();
  const mail = [];
  let n = 0;
  let clock = 1_800_000_000_000;
  const deps = {
    redis: store.redis,
    limit: async () => true,
    send: async (to, subject, html) => { mail.push({ to, subject, html }); return true; },
    ownerSecret: "owner-secret",
    now: () => (clock += 1000),
    random: (bytes) => String(++n).padStart(bytes * 2, "0"),
  };
  const base = createCommunityHandler(deps);
  const ws = createWorkspaceActions({ ...deps, member: base.member, isOwner: base.isOwner });
  const handler = async (req) => (await ws(req, new URL(req.url).searchParams.get("action") ?? "")) ?? base(req);
  const call = (action, { method = "GET", body, cookie, auth, query = "" } = {}) =>
    handler(new Request(`${ORIGIN}/api/community?action=${action}${query}`, {
      method,
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(cookie ? { cookie } : {}),
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }));
  return { store, mail, call };
}

async function signIn(t, body = {}) {
  await t.call("signin", { method: "POST", body: { email: "va@example.invalid", name: "Maria Santos", ...body } });
  const link = /href="([^"]+)"/.exec(t.mail.at(-1).html)[1].replace(/&#38;/g, "&");
  const res = await t.call("verify", { query: `&t=${new URL(link).searchParams.get("t")}` });
  return { cookie: /^([^;]+)/.exec(res.headers.get("set-cookie"))[1], location: res.headers.get("location") };
}

const codeOf = async (t, cookie) => (await (await t.call("profile", { cookie })).json()).profile.code;

test("sign-in with next=workspace lands on /workspace", async () => {
  const t = setup();
  const { location } = await signIn(t, { next: "workspace" });
  assert.equal(location, "/workspace");
  assert.ok(t.store.kv.get(`${K}members`).has("va@example.invalid"));
});

test("signed-out workspace actions are 401", async () => {
  const t = setup();
  for (const a of ["profile", "announcements", "notifications", "members"]) assert.equal((await t.call(a)).status, 401, a);
  assert.equal((await t.call("notifications-read", { method: "POST", body: {} })).status, 401);
});

test("profile update validates and is public by code", async () => {
  const t = setup();
  const { cookie } = await signIn(t);
  assert.equal((await t.call("profile", { method: "POST", cookie, body: { headline: "GHL VA", website: "http://x" } })).status, 400);
  const ok = await t.call("profile", { method: "POST", cookie, body: { headline: "GHL VA", website: "https://x.example", tags: ["GHL", "CRM"] } });
  assert.equal(ok.status, 200);
  const code = await codeOf(t, cookie);
  const pub = (await (await t.call("profile", { cookie, query: `&code=${code}` })).json()).profile;
  assert.equal(pub.headline, "GHL VA");
  assert.deepEqual(pub.tags, ["GHL", "CRM"]);
  assert.equal(pub.email, undefined);
});

test("avatar accepts small images only", async () => {
  const t = setup();
  const { cookie } = await signIn(t);
  assert.equal((await t.call("avatar", { method: "POST", cookie, body: { dataUrl: "data:text/plain;base64,aGk=" } })).status, 400);
  const big = "data:image/png;base64," + Buffer.alloc(120_000).toString("base64");
  assert.equal((await t.call("avatar", { method: "POST", cookie, body: { dataUrl: big } })).status, 413);
  assert.equal((await t.call("avatar", { method: "POST", cookie, body: { dataUrl: `data:image/png;base64,${PNG_1x1}` } })).status, 200);
  const code = await codeOf(t, cookie);
  const img = await t.call("avatar", { query: `&code=${code}` });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal((await (await t.call("profile", { cookie })).json()).profile.avatar, 1);
});

test("announcements are owner-written and member-read", async () => {
  const t = setup();
  const { cookie } = await signIn(t);
  assert.equal((await t.call("announce", { method: "POST", cookie, body: { title: "Welcome", body: "Hi" } })).status, 401);
  const made = await (await t.call("announce", { method: "POST", auth: "owner-secret", body: { title: "Welcome", body: "Hi" } })).json();
  const list = (await (await t.call("announcements", { cookie })).json()).items;
  assert.equal(list.length, 1);
  assert.equal(list[0].title, "Welcome");
  assert.equal((await (await t.call("notifications", { cookie })).json()).unread, 1);
  await t.call("announce-edit", { method: "POST", auth: "owner-secret", body: { id: made.id, title: "Welcome!", body: "Hello" } });
  assert.equal((await (await t.call("announcements", { cookie })).json()).items[0].title, "Welcome!");
  await t.call("announce-delete", { method: "POST", auth: "owner-secret", body: { id: made.id } });
  assert.deepEqual((await (await t.call("announcements", { cookie })).json()).items, []);
});

test("members lists only people who set up a profile, by name, without emails", async () => {
  const t = setup();
  const { cookie: maria } = await signIn(t);
  const { cookie: jo } = await signIn(t, { email: "jo@example.invalid", name: "Jo Reyes" });
  await signIn(t, { email: "quiet@example.invalid", name: "Quiet Person" });

  assert.deepEqual((await (await t.call("members", { cookie: maria })).json()).items, []);
  await t.call("profile", { method: "POST", cookie: maria, body: { headline: "Designer" } });
  await t.call("profile", { method: "POST", cookie: jo, body: { tags: ["Flutter", "Firebase"] } });

  const { items } = await (await t.call("members", { cookie: jo })).json();
  assert.deepEqual(items.map((m) => m.name), ["Jo Reyes", "Maria Santos"]);
  assert.deepEqual(items[0].tags, ["Flutter", "Firebase"]);
  assert.equal(JSON.stringify(items).includes("example.invalid"), false);
});
