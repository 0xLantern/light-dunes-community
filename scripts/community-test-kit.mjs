// Shared fakes for the community workspace tests (scripts/community-*.test.mjs).
import { createCommunityHandler } from "../api/_community.ts";

export const ORIGIN = "https://community.example.invalid";

/** Just enough of Redis for the community handlers. */
export function fakeRedis() {
  const kv = new Map();
  const list = (key) => kv.get(key) ?? [];
  const zset = (key) => kv.get(key) ?? new Map();
  const run = (c) => {
    const [op, key, ...a] = c;
    switch (op) {
      case "GET": return kv.get(key) ?? null;
      case "SET": kv.set(key, String(a[0])); return "OK"; // EX is ignored: tests never wait for expiry
      case "DEL": return kv.delete(key) ? 1 : 0;
      case "SADD": { const s = kv.get(key) ?? new Set(); let added = 0; for (const m of a) if (!s.has(m)) { s.add(m); added++; } kv.set(key, s); return added; }
      case "SREM": { const s = kv.get(key); return s?.delete(a[0]) ? 1 : 0; }
      case "SISMEMBER": return kv.get(key)?.has(a[0]) ? 1 : 0;
      case "SCARD": return kv.get(key)?.size ?? 0;
      case "SMEMBERS": return [...(kv.get(key) ?? [])];
      case "RPUSH": { const l = list(key); l.push(...a); kv.set(key, l); return l.length; }
      case "LPOP": { const l = list(key); const v = l.shift(); kv.set(key, l); return v ?? null; }
      case "LPUSH": { const l = list(key); l.unshift(a[0]); kv.set(key, l); return l.length; }
      case "LTRIM": kv.set(key, list(key).slice(a[0], a[1] === -1 ? undefined : a[1] + 1)); return "OK";
      case "LREM": { const l = list(key); const n = l.filter((x) => x === a[1]).length; kv.set(key, l.filter((x) => x !== a[1])); return n; }
      case "LRANGE": return list(key).slice(a[0], a[1] === -1 ? undefined : a[1] + 1);
      case "LLEN": return list(key).length;
      case "HINCRBY": { const h = kv.get(key) ?? new Map(); const v = Number(h.get(a[0]) ?? 0) + Number(a[1]); h.set(a[0], String(v)); kv.set(key, h); return v; }
      case "HGETALL": return [...(kv.get(key) ?? new Map())].flat();
      case "INCR": { const v = Number(kv.get(key) ?? 0) + 1; kv.set(key, String(v)); return v; }
      case "EXPIRE": return 1;
      case "ZINCRBY": { const z = zset(key); z.set(a[1], (z.get(a[1]) ?? 0) + Number(a[0])); kv.set(key, z); return String(z.get(a[1])); }
      case "ZREVRANGE": {
        const rows = [...zset(key)].sort((x, y) => y[1] - x[1]).slice(a[0], a[1] + 1);
        return a[2] === "WITHSCORES" ? rows.flatMap(([m, s]) => [m, String(s)]) : rows.map(([m]) => m);
      }
      default: throw new Error(`fake redis: ${op}`);
    }
  };
  return { kv, redis: async (cmds) => cmds.map(run) };
}

/**
 * The community API wired the way api/community.ts wires it, with extra
 * action factories (workspace, feed, …) tried first.
 */
export function setup(factories = [], { limit = async () => true } = {}) {
  const store = fakeRedis();
  const mail = [];
  let n = 0;
  let clock = 1_800_000_000_000;
  const deps = {
    redis: store.redis,
    limit,
    send: async (to, subject, html) => { mail.push({ to, subject, html }); return true; },
    ownerSecret: "owner-secret",
    now: () => (clock += 1000),
    random: (bytes) => String(++n).padStart(bytes * 2, "0"),
  };
  const base = createCommunityHandler(deps);
  const actions = factories.map((f) => f({ ...deps, member: base.member, isOwner: base.isOwner }));
  const handler = async (req) => {
    const action = new URL(req.url).searchParams.get("action") ?? "";
    for (const a of actions) {
      const res = await a(req, action);
      if (res) return res;
    }
    return base(req);
  };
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
  const json = async (action, opts) => (await call(action, opts)).json();
  return { store, mail, call, json };
}

/** Sign a member in through the emailed link; returns their cookie. */
export async function signIn(t, email = "va@example.invalid", name = "Maria Santos") {
  await t.call("signin", { method: "POST", body: { email, name } });
  const link = /href="([^"]+)"/.exec(t.mail.at(-1).html)[1].replace(/&#38;/g, "&");
  const res = await t.call("verify", { query: `&t=${new URL(link).searchParams.get("t")}` });
  return /^([^;]+)/.exec(res.headers.get("set-cookie"))[1];
}
