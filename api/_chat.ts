// The workspace chat: one room, read by polling (no live-connection service),
// with reactions, @mentions, small images, and edit/delete. Keys, under
// community:v1:
//   chat         list of message ids, oldest first, last 500
//   cm:<id>      message JSON
//   cimg:<id>    JSON {type, b64}, the message's image (≤150 KB)
import { K, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
};
type Message = {
  id: string;
  email: string;
  text: string;
  image?: string;
  at: number;
  editedAt?: number;
  deleted?: boolean;
  /** emoji -> emails who reacted. */
  reactions?: Record<string, string[]>;
};

export const EMOJI = ["👍", "❤️", "😂", "🎉", "🙏", "👀"];
const KEEP = 500;
const PAGE = 50;
const IMAGE_MAX = 150_000;
const IMAGE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const idOf = (v: unknown) => (typeof v === "string" && /^[a-f0-9]{16}$/.test(v) ? v : "");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const GET_ACTIONS = new Set(["chat", "chat-image"]);
const POST_ACTIONS = new Set(["chat", "chat-edit", "chat-delete", "chat-react"]);

export function createChatActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

  async function recent(): Promise<Message[]> {
    const [ids] = await redis([["LRANGE", `${K}chat`, -PAGE * 4, -1]]);
    const list = (ids as string[]) ?? [];
    if (!list.length) return [];
    return (await redis(list.map((id) => ["GET", `${K}cm:${id}`]))).map((r) => parse<Message>(r)).filter((m): m is Message => m !== null);
  }

  async function load(id: string): Promise<Message | null> {
    const [raw] = await redis([["GET", `${K}cm:${id}`]]);
    return parse<Message>(raw);
  }

  const save = (m: Message) => redis([["SET", `${K}cm:${m.id}`, JSON.stringify(m)]]);

  async function list(viewer: string, after: number) {
    const all = await recent();
    const shown = (after ? all.filter((m) => m.at > after || (m.editedAt ?? 0) > after) : all).slice(-PAGE);
    const emails = [...new Set(shown.map((m) => m.email))];
    const people = emails.length ? await redis(emails.map((e) => ["GET", `${K}m:${e}`])) : [];
    const byEmail = new Map(emails.map((e, i) => [e, parse<Member>(people[i])]));
    return json({
      items: shown.map((m) => {
        const who = byEmail.get(m.email);
        return {
          id: m.id,
          at: m.at,
          name: who?.name ?? "A member",
          code: who?.code ?? "",
          avatar: who?.avatar ?? 0,
          text: m.deleted ? "" : m.text,
          image: !m.deleted && Boolean(m.image),
          edited: Boolean(m.editedAt) && !m.deleted,
          deleted: Boolean(m.deleted),
          mine: m.email === viewer,
          reactions: m.deleted
            ? []
            : Object.entries(m.reactions ?? {}).filter(([, who]) => who.length).map(([emoji, who]) => ({ emoji, count: who.length, mine: who.includes(viewer) })),
        };
      }),
      now: now(),
    });
  }

  /** Notify recent speakers named as @FirstName in the message. */
  async function mentions(me: Member, msg: string, history: Message[]) {
    const named = new Set([...msg.matchAll(/@([\p{L}][\p{L}'-]{1,30})/gu)].map((m) => m[1].toLowerCase()));
    if (!named.size) return;
    const emails = [...new Set(history.map((m) => m.email))].filter((e) => e !== me.email);
    const people = emails.length ? await redis(emails.map((e) => ["GET", `${K}m:${e}`])) : [];
    for (const raw of people) {
      const who = parse<Member>(raw);
      if (who && named.has(who.name.split(/\s+/)[0].toLowerCase())) {
        await notify(redis, who.email, { kind: "mention", text: `${me.name} mentioned you in chat`, href: "/workspace/chat" }, random(8), now());
      }
    }
  }

  return async function chatActions(req: Request, action: string): Promise<Response | null> {
    const url = new URL(req.url);
    const isGet = req.method === "GET";
    if (!(isGet ? GET_ACTIONS : POST_ACTIONS).has(action)) return null;

    let body: Record<string, unknown> = {};
    if (!isGet) {
      if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
      const raw = await req.text();
      if (raw.length > 220_000) return fail("That's too large.", 413);
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return fail("Send JSON.");
      }
    }

    // The owner moderates without a member session.
    const owner = await ctx.isOwner(req);
    if (owner && isGet && action === "chat") return list("", 0);
    if (owner && action === "chat-delete") {
      const m = await load(idOf(body.id));
      if (m) await removeMessage(m);
      return json({ ok: true });
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (isGet && action === "chat") return list(me.email, Math.max(0, Number(url.searchParams.get("after")) || 0));

    if (isGet) {
      const m = await load(idOf(url.searchParams.get("id")));
      if (!m || m.deleted || !m.image) return fail("No such image.", 404);
      const [raw] = await redis([["GET", `${K}cimg:${m.id}`]]);
      const img = parse<{ type: string; b64: string }>(raw);
      if (!img) return fail("No such image.", 404);
      const bytes = Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { "content-type": img.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
    }

    if (action === "chat") {
      const t = text(body.text, 2000);
      let image: { type: string; b64: string } | null = null;
      if (body.image) {
        const m = IMAGE.exec(typeof body.image === "string" ? body.image : "");
        if (!m) return fail("Images must be PNG, JPEG or WebP.");
        if (Math.floor((m[2].length * 3) / 4) > IMAGE_MAX) return fail("That image is too large.", 413);
        image = { type: m[1], b64: m[2] };
      }
      if (!t && !image) return fail("Write a message first.");
      if (!(await ctx.limit("community-chat", req, 30, 600))) return fail("Slow down a little. Try again in a few minutes.", 429);
      const history = await recent();
      const msg: Message = { id: random(8), email: me.email, text: t, at: now(), ...(image ? { image: image.type } : {}) };
      await redis([
        ["SET", `${K}cm:${msg.id}`, JSON.stringify(msg)],
        ...(image ? [["SET", `${K}cimg:${msg.id}`, JSON.stringify(image)] as (string | number)[]] : []),
        ["RPUSH", `${K}chat`, msg.id],
        ["LTRIM", `${K}chat`, -KEEP, -1],
      ]);
      if (t) await mentions(me, t, history.slice(-100));
      return json({ id: msg.id });
    }

    const m = await load(idOf(body.id));
    if (!m || m.deleted) return fail("That message was removed.", 404);

    if (action === "chat-react") {
      const emoji = typeof body.emoji === "string" ? body.emoji : "";
      if (!EMOJI.includes(emoji)) return fail("Pick one of the offered reactions.");
      // shortcut: read-modify-write, so two reactions in the same instant can lose one; move to a Redis set per emoji if chat gets busy.
      const who = new Set(m.reactions?.[emoji] ?? []);
      if (who.has(me.email)) who.delete(me.email);
      else who.add(me.email);
      m.reactions = { ...m.reactions, [emoji]: [...who] };
      await save(m);
      return json({ ok: true });
    }

    if (m.email !== me.email) return fail("You can only change your own messages.", 403);
    if (action === "chat-edit") {
      const t = text(body.text, 2000);
      if (!t && !m.image) return fail("Write a message first.");
      Object.assign(m, { text: t, editedAt: now() });
      await save(m);
      return json({ ok: true });
    }
    await removeMessage(m);
    return json({ ok: true });
  };

  // Deleted messages stay as a "removed" line, so replies still make sense.
  async function removeMessage(m: Message) {
    Object.assign(m, { deleted: true, text: "", editedAt: now() });
    delete m.reactions;
    await redis([["SET", `${K}cm:${m.id}`, JSON.stringify(m)], ["DEL", `${K}cimg:${m.id}`]]);
  }
}
