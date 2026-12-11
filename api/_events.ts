// Events: meetups, demo days and workshops the owner posts; members say they're
// going (docs/superpowers/specs/2026-12-06-events-design.md).
// Keys, under community:v1:
//   events         set of event ids
//   event:<id>     JSON Event
//   going:<id>     set of member emails who said they're going
//   reminded:<id>  set of member emails already reminded of it
//   wait:<id>      list of member emails waiting for a seat, first come first
//   came:<id>      set of member emails the owner checked in
//   photos:<id>    list of JSON {id, by:{email,name}, at}, oldest first, at most 12
//   ephoto:<pid>   JSON {type, b64}, one photo (≤150 KB)
import { K, audit, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** The owner's own member account: posts and deletes events. */
  ownerEmail?: string;
};
/** capacity 0 means no limit; past it, members join wait:<id> in order. */
export type Event = { id: string; title: string; at: number; place: string; link: string; detail: string; capacity: number; created: number };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** An event stays listed this long after it starts. */
const GRACE = 6 * 3600_000;
/** Reminders go out within this window before the start. */
const DAY = 24 * 3600_000;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const isHttp = (raw: string) => {
  try {
    return ["http:", "https:"].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
};

const ACTIONS = new Set(["events", "event-add", "event-edit", "event-delete", "event-going", "event-remind", "event-checkin", "event-photo", "event-photo-add", "event-photo-delete"]);
const IMAGE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const PHOTO_MAX = 150_000;
type Photo = { id: string; by: { email: string; name: string }; at: number };

/** The editable fields of an event, checked; shared by add and edit. */
function fields(b: Record<string, unknown>): Omit<Event, "id" | "created"> | Response {
  const title = str(b.title);
  const place = str(b.place);
  const link = str(b.link);
  const detail = str(b.detail);
  const at = typeof b.at === "number" && Number.isFinite(b.at) ? b.at : NaN;
  if (!title || title.length > 120) return fail("Give it a title, up to 120 characters.");
  if (Number.isNaN(at)) return fail("Pick a date and time.");
  if (place.length > 200) return fail("Keep the place under 200 characters.");
  if (link && (link.length > 500 || !isHttp(link))) return fail("The link must be a web address (http or https), up to 500 characters.");
  if (detail.length > 2000) return fail("Keep the detail under 2000 characters.");
  const capacity = b.capacity === undefined || b.capacity === null ? 0 : b.capacity;
  if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 0 || capacity > 10_000) return fail("Seats must be a whole number, or empty for no limit.");
  return { title, at, place, link, detail, capacity };
}

export function createEventActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const owner = ctx.ownerEmail?.trim().toLowerCase();
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
  const key = (id: string) => `${K}event:${id}`;
  const goingKey = (id: string) => `${K}going:${id}`;
  const remindedKey = (id: string) => `${K}reminded:${id}`;
  const waitKey = (id: string) => `${K}wait:${id}`;
  const cameKey = (id: string) => `${K}came:${id}`;
  const photosKey = (id: string) => `${K}photos:${id}`;
  const photoKey = (pid: string) => `${K}ephoto:${pid}`;

  /** Moves people from the front of the waitlist into free seats, telling each. */
  async function promote(e: Event) {
    if (!e.capacity) return;
    for (;;) {
      const [count, [next]] = (await redis([["SCARD", goingKey(e.id)], ["LRANGE", waitKey(e.id), 0, 0]])) as [number, string[]];
      if (!next || count >= e.capacity) return;
      await redis([["LREM", waitKey(e.id), 0, next], ["SADD", goingKey(e.id), next]]);
      await notify(redis, next, { kind: "event", text: `You're in: ${e.title}`, href: "/workspace/events" }, random(8), now());
    }
  }

  async function body(req: Request, max = 5_000): Promise<Record<string, unknown> | Response> {
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    try {
      const raw = await req.text();
      if (raw.length > max) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  return async function eventActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    const canManage = !!owner && me.email.trim().toLowerCase() === owner;

    if (action === "events") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const [ids] = await redis([["SMEMBERS", `${K}events`]]);
      const list = (ids as string[]) ?? [];
      const raws = list.length ? await redis(list.map((id) => ["GET", key(id)])) : [];
      const cutoff = now() - GRACE;
      const all = raws.map((r) => parse<Event>(r)).filter((e): e is Event => e !== null);
      const upcoming = all.filter((e) => e.at > cutoff).sort((a, b) => a.at - b.at);
      const ended = all.filter((e) => e.at <= cutoff).sort((a, b) => b.at - a.at).slice(0, 20);
      const sets = (upcoming.length ? await redis(upcoming.map((e) => ["SMEMBERS", goingKey(e.id)])) : []) as string[][];
      const waits = (upcoming.length ? await redis(upcoming.map((e) => ["LRANGE", waitKey(e.id), 0, -1])) : []) as string[][];
      const endedSets = (ended.length ? await redis(ended.flatMap((e) => [["SMEMBERS", goingKey(e.id)], ["SMEMBERS", cameKey(e.id)], ["LRANGE", photosKey(e.id), 0, -1]])) : []) as string[][];
      const endedGoing = ended.map((_, i) => endedSets[i * 3] ?? []);
      const endedCame = ended.map((_, i) => endedSets[i * 3 + 1] ?? []);
      const endedPhotos = ended.map((_, i) => (endedSets[i * 3 + 2] ?? []).map((r) => JSON.parse(r) as Photo));
      const emails = [...new Set([...sets.flat(), ...(canManage ? endedGoing.flat() : [])])];
      const members = emails.length ? await redis(emails.map((e) => ["GET", `${K}m:${e}`])) : [];
      const people = new Map(emails.map((e, i) => [e, parse<Member>(members[i])]));
      const names = new Map(emails.map((e) => [e, people.get(e)?.name ?? "A member"]));
      const items = upcoming.map((e, i) => ({
        ...e, capacity: e.capacity ?? 0, going: sets[i].map((m) => names.get(m)!), mine: sets[i].includes(me.email),
        waiting: waits[i].length, mineWaiting: waits[i].includes(me.email),
      }));
      const past = ended.map((e, i) => ({
        id: e.id, title: e.title, at: e.at, place: e.place, going: endedGoing[i].length, came: endedCame[i].length,
        photos: endedPhotos[i].map((p) => ({ id: p.id, by: p.by.name, mine: p.by.email === me.email })),
        canAddPhoto: canManage || endedGoing[i].includes(me.email),
        // Only the owner sees who said they'd come, to check them in.
        ...(canManage ? { people: endedGoing[i].map((m) => ({ code: people.get(m)?.code ?? "", name: names.get(m)!, came: endedCame[i].includes(m) })) } : {}),
      }));
      return json({ items, past, canManage });
    }

    if (action === "event-photo") {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const pid = new URL(req.url).searchParams.get("p") ?? "";
      const raw = /^[a-f0-9]{16}$/.test(pid) ? (await redis([["GET", photoKey(pid)]]))[0] : null;
      if (typeof raw !== "string") return fail("No such photo.", 404);
      const { type, b64 } = JSON.parse(raw) as { type: string; b64: string };
      return new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { headers: { "content-type": type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
    }

    const b = await body(req, action === "event-photo-add" ? 220_000 : 5_000);
    if (b instanceof Response) return b;

    if (action === "event-remind") {
      // No cron: the bell asks on load, and each member hears once per event (reminded:<id>).
      const [ids] = await redis([["SMEMBERS", `${K}events`]]);
      const list = (ids as string[]) ?? [];
      const raws = list.length ? await redis(list.map((i) => ["GET", key(i)])) : [];
      const t = now();
      const due = raws.map((r) => parse<Event>(r)).filter((e): e is Event => e !== null && e.at > t && e.at <= t + DAY);
      const going = (due.length ? await redis(due.map((e) => ["SISMEMBER", goingKey(e.id), me.email])) : []) as number[];
      for (const [i, e] of due.entries()) {
        if (!going[i]) continue;
        const [first] = await redis([["SADD", remindedKey(e.id), me.email]]);
        if (first) await notify(redis, me.email, { kind: "event", text: `Reminder: ${e.title} starts within a day`, href: "/workspace/events" }, random(8), t);
      }
      return json({ ok: true });
    }

    if (action === "event-add") {
      if (!canManage) return fail("Only the owner posts events.", 403);
      const f = fields(b);
      if (f instanceof Response) return f;
      const repeat = b.repeat === undefined ? 1 : b.repeat;
      if (typeof repeat !== "number" || !Number.isInteger(repeat) || repeat < 1 || repeat > 12) return fail("Repeat it for 1 to 12 weeks.");
      const e: Event = { id: random(8), ...f, created: now() };
      const { title } = f;
      // A weekly series is separate events, one week apart; each takes its own RSVPs.
      for (let w = 0; w < repeat; w++) {
        const one = w === 0 ? e : { ...e, id: random(8), at: e.at + w * 7 * 86400_000 };
        await redis([["SET", key(one.id), JSON.stringify(one)], ["SADD", `${K}events`, one.id]]);
      }
      // shortcut: one write per member; merge events into the notifications read past a few thousand members.
      const [emails] = await redis([["SMEMBERS", `${K}members`]]);
      for (const email of ((emails as string[]) ?? []).filter((m) => m !== me.email)) {
        await notify(redis, email, { kind: "event", text: `New event: ${title}`, href: "/workspace/events" }, random(8), e.created);
      }
      await audit(redis, repeat > 1 ? `Posted the event "${title}" for ${repeat} weeks` : `Posted the event "${title}"`, now());
      return json({ id: e.id });
    }

    const id = str(b.id).slice(0, 40);
    const e = parse<Event>((await redis([["GET", key(id)]]))[0]);
    if (!e) return fail("That event is gone.", 404);

    if (action === "event-edit") {
      if (!canManage) return fail("Only the owner edits events.", 403);
      const f = fields(b);
      if (f instanceof Response) return f;
      // Same id, so the RSVP list stays; members aren't re-notified for a fix.
      await redis([["SET", key(id), JSON.stringify({ ...e, ...f })]]);
      await promote({ ...e, ...f });
      await audit(redis, `Edited the event "${f.title}"`, now());
      // A new time means a new reminder.
      if (f.at !== e.at) await redis([["DEL", remindedKey(id)]]);
      if (f.at !== e.at || f.place !== e.place) {
        // Only those going need to know about a new time or place.
        const [emails] = await redis([["SMEMBERS", goingKey(id)]]);
        for (const email of ((emails as string[]) ?? []).filter((m) => m !== me.email)) {
          await notify(redis, email, { kind: "event", text: `Changed: ${f.title} has a new time or place`, href: "/workspace/events" }, random(8), now());
        }
      }
      return json({ ok: true });
    }

    if (action === "event-delete") {
      if (!canManage) return fail("Only the owner deletes events.", 403);
      const photos = ((await redis([["LRANGE", photosKey(id), 0, -1]]))[0] as string[]) ?? [];
      if (photos.length) await redis(photos.map((r) => ["DEL", photoKey((JSON.parse(r) as Photo).id)]));
      await redis([["SREM", `${K}events`, id], ["DEL", key(id)], ["DEL", goingKey(id)], ["DEL", remindedKey(id)], ["DEL", waitKey(id)], ["DEL", cameKey(id)], ["DEL", photosKey(id)]]);
      await audit(redis, `Deleted the event "${e.title}"`, now());
      return json({ ok: true });
    }

    if (action === "event-checkin") {
      if (!canManage) return fail("Only the owner checks people in.", 403);
      if (e.at > now()) return fail("Check people in once it has started.");
      const code = str(b.code);
      const going = ((await redis([["SMEMBERS", goingKey(id)]]))[0] as string[]) ?? [];
      const recs = going.length ? await redis(going.map((m) => ["GET", `${K}m:${m}`])) : [];
      const email = going.find((_, i) => parse<Member>(recs[i])?.code === code);
      if (!email) return fail("They didn't say they were going.", 404);
      const [had] = await redis([["SISMEMBER", cameKey(id), email]]);
      await redis([[had ? "SREM" : "SADD", cameKey(id), email]]);
      return json({ came: !had });
    }

    if (action === "event-photo-add") {
      if (e.at > now()) return fail("Add photos once it has started.");
      const [went] = await redis([["SISMEMBER", goingKey(id), me.email]]);
      if (!went && !canManage) return fail("Only people who went can add photos.", 403);
      const m = IMAGE.exec(typeof b.image === "string" ? b.image : "");
      if (!m) return fail("Choose a PNG, JPEG or WebP image.");
      if (Math.floor((m[2].length * 3) / 4) > PHOTO_MAX) return fail("That photo is too large.", 413);
      const [count] = await redis([["LLEN", photosKey(id)]]);
      if ((count as number) >= 12) return fail("This event has 12 photos already.");
      if (!(await ctx.limit("community-event-photo", req, 20, 86400))) return fail("You've added a lot of photos today. Try again tomorrow.", 429);
      const p: Photo = { id: random(8), by: { email: me.email, name: me.name }, at: now() };
      await redis([["SET", photoKey(p.id), JSON.stringify({ type: m[1], b64: m[2] })], ["RPUSH", photosKey(id), JSON.stringify(p)]]);
      return json({ id: p.id });
    }

    if (action === "event-photo-delete") {
      const raws = ((await redis([["LRANGE", photosKey(id), 0, -1]]))[0] as string[]) ?? [];
      const raw = raws.find((r) => (JSON.parse(r) as Photo).id === str(b.photo));
      if (!raw) return fail("That photo is gone.", 404);
      if ((JSON.parse(raw) as Photo).by.email !== me.email && !canManage) return fail("Only the person who added it can delete it.", 403);
      await redis([["LREM", photosKey(id), 0, raw], ["DEL", photoKey(str(b.photo))]]);
      return json({ ok: true });
    }

    // event-going: toggles a seat, or a waitlist place when the event is full.
    const [had, queue, count] = (await redis([["SISMEMBER", goingKey(id), me.email], ["LRANGE", waitKey(id), 0, -1], ["SCARD", goingKey(id)]])) as [number, string[], number];
    if (had) {
      await redis([["SREM", goingKey(id), me.email]]);
      await promote(e);
      return json({ mine: false, waiting: false });
    }
    if (queue.includes(me.email)) {
      await redis([["LREM", waitKey(id), 0, me.email]]);
      return json({ mine: false, waiting: false });
    }
    if (e.capacity && count >= e.capacity) {
      await redis([["RPUSH", waitKey(id), me.email]]);
      return json({ mine: false, waiting: true });
    }
    await redis([["SADD", goingKey(id), me.email]]);
    return json({ mine: true, waiting: false });
  };
}
