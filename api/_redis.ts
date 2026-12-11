// Upstash Redis over REST, found from whichever env pair Vercel's integration set
// (KV_REST_API_URL/_TOKEN or UPSTASH_REDIS_REST_URL/_TOKEN, optionally prefixed).
type Cmd = (string | number)[];

function findRedisRest(): { url: string; token: string } | null {
  const env = process.env as Record<string, string | undefined>;
  for (const key of Object.keys(env)) {
    if (!/(KV_REST_API|UPSTASH_REDIS_REST)_URL$/.test(key) || !env[key]) continue;
    const token = env[key.slice(0, -"_URL".length) + "_TOKEN"];
    if (token) return { url: env[key]!, token };
  }
  return null;
}

/** Run commands as one pipeline and return each result, throwing on any error. */
export async function redis(cmds: Cmd[]): Promise<unknown[]> {
  const store = findRedisRest();
  if (!store) throw new Error("no Redis store connected");
  const res = await fetch(`${store.url}/pipeline`, {
    method: "POST",
    headers: { authorization: `Bearer ${store.token}`, "content-type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  const out = (await res.json()) as Array<{ result?: unknown; error?: string }>;
  return out.map((o) => {
    if (o.error) throw new Error(`redis: ${o.error}`);
    return o.result;
  });
}

const clientIp = (req: Request) => (req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || "anon";

/** True while this IP has made at most `max` calls named `name` in the current window. */
export async function underLimit(name: string, req: Request, max: number, windowSec: number): Promise<boolean> {
  const key = `community:v1:rl:${name}:${clientIp(req)}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const [n] = await redis([["INCR", key], ["EXPIRE", key, windowSec]]);
  return Number(n) <= max;
}

/** Where donation notices are emailed. */
export const OWNER_EMAIL = (process.env.OWNER_EMAIL || "hi@xerxesduane.com").trim().toLowerCase();
