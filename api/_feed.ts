// The workspace's community feed: posts, comments, likes, reports, pins and
// a points leaderboard. Posts go live at once; members report what breaks
// the rules and the owner acts from the admin page. Keys, under community:v1:
//   feed            list of post ids, newest first
//   pins            set of pinned post ids
//   p:<id>          post JSON
//   pl:<id>         set of emails who liked the post
//   pc:<id>         list of comment ids, oldest first
//   c:<id>          comment JSON
//   pts             sorted set, email -> points
//   reports         set of "post:<id>" / "comment:<id>" awaiting the owner
//   rp:<kind>:<id>  set of emails who reported it
//   rpw:<kind>:<id> the latest reason given
//   pv:<id>         JSON { [email]: optionIndex }, votes on the post's poll
import { K, notify, type Deps, type Member } from "./_community.js";
import { isPro } from "../src/community/plans.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
/** poll: 2 to 4 options a member picks one of. */
type Post = { id: string; email: string; text: string; at: number; poll?: string[] };
type Comment = { id: string; post: string; email: string; text: string; at: number };

const PAGE = 20;
const POINTS = { post: 5, comment: 2, like: 1 };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const id32 = (v: unknown) => (typeof v === "string" && /^[a-f0-9]{16}$/.test(v) ? v : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const GET_ACTIONS = new Set(["feed", "post", "leaderboard", "reports"]);
const POST_ACTIONS = new Set(["post", "post-delete", "like", "comment", "comment-delete", "report", "pin", "report-dismiss", "vote"]);

export function createFeedActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;

  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

  /** Name, code and avatar for each author, in one round trip. */
  async function authors(emails: string[]): Promise<Map<string, Member>> {
    const unique = [...new Set(emails)];
    const raws = unique.length ? await redis(unique.map((e) => ["GET", `${K}m:${e}`])) : [];
    return new Map(unique.map((e, i) => [e, parse<Member>(raws[i])]).filter((x): x is [string, Member] => x[1] !== null));
  }

  function byline(m: Member | undefined) {
    return { name: m?.name ?? "A member", code: m?.code ?? "", avatar: m?.avatar ?? 0, headline: m?.headline ?? "", pro: isPro(m, now()) };
  }

  async function shapePosts(posts: Post[], viewer: string) {
    if (!posts.length) return [];
    const [people, counts, pins] = await Promise.all([
      authors(posts.map((p) => p.email)),
      redis(posts.flatMap((p) => [["SCARD", `${K}pl:${p.id}`], ["SISMEMBER", `${K}pl:${p.id}`, viewer], ["LLEN", `${K}pc:${p.id}`]])),
      redis([["SMEMBERS", `${K}pins`]]),
    ]);
    const pinned = new Set((pins[0] as string[]) ?? []);
    const polled = posts.filter((p) => p.poll);
    const votes = new Map(polled.length ? (await redis(polled.map((p) => ["GET", `${K}pv:${p.id}`]))).map((r, i) => [polled[i].id, parse<Record<string, number>>(r) ?? {}]) : []);
    // Members see the counts and their own choice, never who voted for what.
    const pollOf = (p: Post) => {
      if (!p.poll) return undefined;
      const v = votes.get(p.id) ?? {};
      return { options: p.poll.map((text, i) => ({ text, votes: Object.values(v).filter((x) => x === i).length })), mine: viewer in v ? v[viewer] : null };
    };
    return posts.map((p, i) => ({
      poll: pollOf(p),
      id: p.id,
      text: p.text,
      at: p.at,
      ...byline(people.get(p.email)),
      likes: Number(counts[i * 3]),
      liked: Number(counts[i * 3 + 1]) === 1,
      comments: Number(counts[i * 3 + 2]),
      pinned: pinned.has(p.id),
      mine: p.email === viewer,
    }));
  }

  async function loadPosts(ids: string[]): Promise<Post[]> {
    if (!ids.length) return [];
    return (await redis(ids.map((id) => ["GET", `${K}p:${id}`]))).map((r) => parse<Post>(r)).filter((p): p is Post => p !== null);
  }

  async function feed(me: Member, offset: number) {
    const [ids, pins] = await redis([["LRANGE", `${K}feed`, offset, offset + PAGE - 1], ["SMEMBERS", `${K}pins`]]);
    const pinned = offset === 0 ? ((pins as string[]) ?? []) : [];
    const order = [...pinned, ...((ids as string[]) ?? []).filter((id) => !pinned.includes(id))];
    const items = await shapePosts(await loadPosts(order), me.email);
    return json({ items, next: ((ids as string[]) ?? []).length === PAGE ? offset + PAGE : null });
  }

  async function thread(me: Member, id: string) {
    const [p] = await loadPosts([id]);
    if (!p) return fail("That post was removed.", 404);
    const [cids] = await redis([["LRANGE", `${K}pc:${id}`, 0, 199]]);
    const comments = (await redis(((cids as string[]) ?? []).map((c) => ["GET", `${K}c:${c}`])))
      .map((r) => parse<Comment>(r))
      .filter((c): c is Comment => c !== null);
    const people = await authors(comments.map((c) => c.email));
    const [post] = await shapePosts([p], me.email);
    return json({
      post,
      comments: comments.map((c) => ({ id: c.id, text: c.text, at: c.at, ...byline(people.get(c.email)), mine: c.email === me.email })),
    });
  }

  async function leaderboard() {
    const [rows] = await redis([["ZREVRANGE", `${K}pts`, 0, 19, "WITHSCORES"]]);
    const flat = (rows as string[]) ?? [];
    const pairs: [string, number][] = [];
    for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i], Number(flat[i + 1])]);
    const people = await authors(pairs.map(([e]) => e));
    return json({ items: pairs.map(([e, points], i) => ({ rank: i + 1, points, ...byline(people.get(e)) })) });
  }

  async function reports() {
    const [keys] = await redis([["SMEMBERS", `${K}reports`]]);
    const list = (keys as string[]) ?? [];
    if (!list.length) return json({ items: [] });
    const rows = await redis(list.flatMap((key) => {
      const [kind, id] = key.split(":");
      return [["GET", `${K}${kind === "post" ? "p" : "c"}:${id}`], ["SCARD", `${K}rp:${key}`], ["GET", `${K}rpw:${key}`]];
    }));
    const items = list
      .map((key, i) => {
        const item = parse<Post | Comment>(rows[i * 3]);
        const [kind, id] = key.split(":");
        return item && { kind, id, text: item.text, count: Number(rows[i * 3 + 1]), reason: (rows[i * 3 + 2] as string | null) ?? "", at: item.at };
      })
      .filter(Boolean);
    return json({ items });
  }

  async function removePost(id: string) {
    const [cids] = await redis([["LRANGE", `${K}pc:${id}`, 0, -1]]);
    await redis([
      ["LREM", `${K}feed`, 0, id],
      ["SREM", `${K}pins`, id],
      ["DEL", `${K}p:${id}`],
      ["DEL", `${K}pl:${id}`],
      ["DEL", `${K}pc:${id}`],
      ["DEL", `${K}pv:${id}`],
      ...((cids as string[]) ?? []).map((c): (string | number)[] => ["DEL", `${K}c:${c}`]),
      ["SREM", `${K}reports`, `post:${id}`],
    ]);
  }

  async function removeComment(c: Comment) {
    await redis([["LREM", `${K}pc:${c.post}`, 0, c.id], ["DEL", `${K}c:${c.id}`], ["SREM", `${K}reports`, `comment:${c.id}`]]);
  }

  return async function feedActions(req: Request, action: string): Promise<Response | null> {
    const url = new URL(req.url);
    const isGet = req.method === "GET";
    if (!(isGet ? GET_ACTIONS : POST_ACTIONS).has(action)) return null;

    let body: Record<string, unknown> = {};
    if (!isGet) {
      if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
      const raw = await req.text();
      if (raw.length > 10_000) return fail("That's too long.", 413);
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return fail("Send JSON.");
      }
    }

    const owner = await ctx.isOwner(req);
    if (action === "reports") return owner ? reports() : fail("Not allowed.", 401);
    if (action === "pin") {
      if (!owner) return fail("Not allowed.", 401);
      const id = id32(body.id);
      await redis([[body.pinned ? "SADD" : "SREM", `${K}pins`, id]]);
      return json({ ok: true });
    }
    if (action === "report-dismiss") {
      if (!owner) return fail("Not allowed.", 401);
      const key = `${body.kind === "comment" ? "comment" : "post"}:${id32(body.id)}`;
      await redis([["SREM", `${K}reports`, key], ["DEL", `${K}rp:${key}`], ["DEL", `${K}rpw:${key}`]]);
      return json({ ok: true });
    }
    // The owner moderates without a member session.
    if (owner && action === "post-delete") {
      await removePost(id32(body.id));
      return json({ ok: true });
    }
    if (owner && action === "comment-delete") {
      const [c] = (await redis([["GET", `${K}c:${id32(body.id)}`]])).map((r) => parse<Comment>(r));
      if (c) await removeComment(c);
      return json({ ok: true });
    }

    // The admin page reads the feed to pin and remove posts.
    if (owner && isGet && action === "feed") return feed({ email: "" } as Member, 0);

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (isGet) {
      if (action === "feed") return feed(me, Math.max(0, Number(url.searchParams.get("offset")) || 0));
      if (action === "post") return thread(me, id32(url.searchParams.get("id")));
      return leaderboard();
    }

    if (action === "post") {
      const t = text(body.text, 3000);
      if (t.length < 2) return fail("Write something first.");
      if (!(await ctx.limit("community-post", req, 10, 86400))) return fail("You've posted a lot today. Try again tomorrow.", 429);
      const rawPoll = Array.isArray(body.poll) ? body.poll.map((o) => text(o, 81)).filter(Boolean) : [];
      if (rawPoll.length && (rawPoll.length < 2 || rawPoll.length > 4 || rawPoll.some((o) => o.length > 80))) return fail("A poll needs 2 to 4 options, each up to 80 characters.");
      const p: Post = { id: random(8), email: me.email, text: t, at: now(), ...(rawPoll.length ? { poll: rawPoll } : {}) };
      await redis([["SET", `${K}p:${p.id}`, JSON.stringify(p)], ["LPUSH", `${K}feed`, p.id], ["ZINCRBY", `${K}pts`, POINTS.post, me.email]]);
      return json({ id: p.id });
    }

    if (action === "post-delete") {
      const [p] = await loadPosts([id32(body.id)]);
      if (!p) return fail("That post was removed.", 404);
      if (p.email !== me.email) return fail("You can only delete your own posts.", 403);
      await removePost(p.id);
      return json({ ok: true });
    }

    if (action === "vote") {
      const [p] = (await redis([["GET", `${K}p:${id32(body.id)}`]])).map((r) => parse<Post>(r));
      if (!p?.poll) return fail("That poll is gone.", 404);
      const option = typeof body.option === "number" && Number.isInteger(body.option) ? body.option : -1;
      if (option < 0 || option >= p.poll.length) return fail("Pick one of the options.");
      const [raw] = await redis([["GET", `${K}pv:${p.id}`]]);
      const v = parse<Record<string, number>>(raw) ?? {};
      // Tapping your own choice again takes the vote back.
      if (v[me.email] === option) delete v[me.email]; else v[me.email] = option;
      await redis([["SET", `${K}pv:${p.id}`, JSON.stringify(v)]]);
      return json({ mine: me.email in v ? v[me.email] : null });
    }

    if (action === "like") {
      const [p] = await loadPosts([id32(body.id)]);
      if (!p) return fail("That post was removed.", 404);
      const [added] = await redis([["SADD", `${K}pl:${p.id}`, me.email]]);
      if (Number(added) === 1) {
        if (p.email !== me.email) await redis([["ZINCRBY", `${K}pts`, POINTS.like, p.email]]);
        return json({ liked: true });
      }
      await redis([["SREM", `${K}pl:${p.id}`, me.email]]);
      if (p.email !== me.email) await redis([["ZINCRBY", `${K}pts`, -POINTS.like, p.email]]);
      return json({ liked: false });
    }

    if (action === "comment") {
      const [p] = await loadPosts([id32(body.post)]);
      if (!p) return fail("That post was removed.", 404);
      const t = text(body.text, 1500);
      if (t.length < 2) return fail("Write something first.");
      if (!(await ctx.limit("community-comment", req, 60, 86400))) return fail("You've commented a lot today. Try again tomorrow.", 429);
      const c: Comment = { id: random(8), post: p.id, email: me.email, text: t, at: now() };
      await redis([["SET", `${K}c:${c.id}`, JSON.stringify(c)], ["RPUSH", `${K}pc:${p.id}`, c.id], ["ZINCRBY", `${K}pts`, POINTS.comment, me.email]]);
      if (p.email !== me.email) {
        await notify(redis, p.email, { kind: "comment", text: `${me.name} commented on your post`, href: `/workspace/feed/${p.id}` }, random(8), now());
      }
      return json({ id: c.id });
    }

    if (action === "comment-delete") {
      const [c] = (await redis([["GET", `${K}c:${id32(body.id)}`]])).map((r) => parse<Comment>(r));
      if (!c) return fail("That comment was removed.", 404);
      if (c.email !== me.email) return fail("You can only delete your own comments.", 403);
      await removeComment(c);
      return json({ ok: true });
    }

    // report
    const kind = body.kind === "comment" ? "comment" : "post";
    const id = id32(body.id);
    const [exists] = await redis([["GET", `${K}${kind === "post" ? "p" : "c"}:${id}`]]);
    if (typeof exists !== "string") return fail("That was already removed.", 404);
    const key = `${kind}:${id}`;
    await redis([
      ["SADD", `${K}reports`, key],
      ["SADD", `${K}rp:${key}`, me.email],
      ["SET", `${K}rpw:${key}`, text(body.reason, 300)],
    ]);
    return json({ ok: true });
  };
}
