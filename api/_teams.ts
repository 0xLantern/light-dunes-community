// Teams: a member (a pastor, a manager) creates a team for a course and shares an invite link;
// people who join start the course, and the leader sees how far each one got.
// Spec: docs/superpowers/specs/2026-12-06-courses-design.md
// Keys, under community:v1:
//   team:<id>         JSON Team
//   teamcode:<code>   team id for an invite code
//   teams:<email>     set of team ids the member leads or belongs to
//   tinv:<team>       JSON Invite[] emailed by the leader (one reminder after 7 days if not joined)
//   teamsall          set of every team id (for the team certificate check in teamTick)
// Spec (batch 5): docs/superpowers/specs/2026-12-06-workshops-5-design.md
import { K, notify, type Deps, type Member } from "./_community.js";
import { mailWrap } from "./_bookings.js";
import { readCourse, progressKey, startCmds, type Progress } from "./_courses.js";
import { cell } from "./_ops.js";

type Ctx = Deps & { member: (req: Request) => Promise<Member | null> };
/** cert: the team certificate, once every member (2 or more) has finished the course. */
type Team = { id: string; name: string; slug: string; code: string; leader: string; members: string[]; at: number; cert?: string };
type Invite = { email: string; at: number; nudged?: boolean };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const DAY = 86_400_000;
const inviteUrl = (origin: string, t: Team) => `${origin}/courses/${t.slug}?team=${t.code}`;

/** Gives the team its certificate when 2+ members have all finished; notifies the leader. True when it was awarded now. */
async function awardTeam(ctx: Deps, team: Team): Promise<boolean> {
  if (team.cert || team.members.length < 2) return false;
  const { redis } = ctx;
  const done = await redis(team.members.map((e) => ["SISMEMBER", `${K}cdone:${team.slug}`, e]));
  if (!done.every(Boolean)) return false;
  const course = await readCourse(redis, team.slug);
  const now = (ctx.now ?? Date.now)();
  const random = ctx.random ?? randomHex;
  team.cert = random(8);
  await redis([
    ["SET", `${K}cert:${team.cert}`, JSON.stringify({ name: team.name, course: course?.title ?? "", slug: team.slug, at: now, kind: "team" })],
    ["SET", `${K}team:${team.id}`, JSON.stringify(team)],
  ]);
  await notify(redis, team.leader, { kind: "course", text: `Everyone in "${team.name}" finished. Your team certificate is ready.`, href: `/certificate/${team.cert}` }, random(8), now);
  return true;
}

/** One reminder, 7 days after an emailed invite, to people who haven't joined; team certificates. Run by workshop-tick. */
export async function teamTick(ctx: Deps, origin: string): Promise<number> {
  const { redis } = ctx;
  const now = (ctx.now ?? Date.now)();
  const [all] = (await redis([["SMEMBERS", `${K}teamsall`]])) as string[][];
  for (const id of all ?? []) {
    const team = parse<Team>((await redis([["GET", `${K}team:${id}`]]))[0]);
    if (team) await awardTeam(ctx, team);
  }
  const [keys] = (await redis([["SMEMBERS", `${K}tinvs`]])) as string[][];
  let sent = 0;
  for (const id of keys ?? []) {
    const [rawT, rawI] = await redis([["GET", `${K}team:${id}`], ["GET", `${K}tinv:${id}`]]);
    const team = parse<Team>(rawT);
    const invites = parse<Invite[]>(rawI) ?? [];
    if (!team) continue;
    const due = invites.filter((x) => !x.nudged && !team.members.includes(x.email) && x.at + 7 * DAY <= now);
    if (!due.length) continue;
    const [rawL] = await redis([["GET", `${K}m:${team.leader}`]]);
    const leader = parse<Member>(rawL)?.name ?? "Your team leader";
    for (const x of due) {
      x.nudged = true;
      await ctx.send(x.email, `A reminder: join "${team.name}"`, mailWrap(`<p>Hi,</p><p>${esc(leader)} invited you to take a free course with "${esc(team.name)}" last week.</p><p><a href="${esc(inviteUrl(origin, team))}">Join the team and start</a>. It takes a minute and needs no password.</p>`));
      sent++;
    }
    await redis([["SET", `${K}tinv:${id}`, JSON.stringify(invites)]]);
  }
  return sent;
}

const ACTIONS = new Set(["team-create", "team-join", "team", "teams", "team-invite", "team-csv"]);
const MAX_LED = 10;
const MAX_MEMBERS = 200;

export function createTeamActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const getTeam = async (id: string) => (/^[a-f0-9]{8,32}$/.test(id) ? parse<Team>((await redis([["GET", `${K}team:${id}`]]))[0]) : null);

  return async function teamActions(req: Request, action: string): Promise<Response | null> {
    if (!ACTIONS.has(action)) return null;
    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (action === "teams") {
        const [ids] = (await redis([["SMEMBERS", `${K}teams:${me.email}`]])) as string[][];
        const teams = ids?.length ? (await redis(ids.map((id) => ["GET", `${K}team:${id}`]))).map((r) => parse<Team>(r)).filter((x): x is Team => x !== null) : [];
        const titles = await Promise.all(teams.map((x) => readCourse(redis, x.slug)));
        return json({ items: teams.sort((a, b) => b.at - a.at).map((x, i) => ({
          id: x.id, name: x.name, slug: x.slug, course: titles[i]?.title ?? "", size: x.members.length, leader: x.leader === me.email,
        })) });
      }
      if (action === "team-csv") {
        // The leader's download of each member's progress (batch 6): names only, no emails.
        const team = await getTeam(url.searchParams.get("id") ?? "");
        if (!team || team.leader !== me.email) return fail("No such team.", 404);
        const course = await readCourse(redis, team.slug);
        const ids = course?.lessons.map((l) => l.id) ?? [];
        const rows = await redis(team.members.flatMap((email) => [["GET", `${K}m:${email}`], ["GET", progressKey(team.slug, email)]]));
        const lines = [["Name", "Lessons done", "Lessons", "Finished"], ...team.members.map((_, i) => {
          const p = parse<Progress>(rows[i * 2 + 1]) ?? { done: [] };
          return [parse<Member>(rows[i * 2])?.name ?? "A member", ids.filter((id) => p.done.includes(id)).length, ids.length, p.cert ? "yes" : "no"];
        })];
        const file = `${team.name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "team"}-progress.csv`;
        return new Response(lines.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n", {
          headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}"`, "cache-control": "no-store" },
        });
      }
      if (action === "team") {
        const team = await getTeam(url.searchParams.get("id") ?? "");
        if (!team || !team.members.includes(me.email)) return fail("No such team.", 404);
        await redis([["SADD", `${K}teamsall`, team.id]]);
        await awardTeam(ctx, team);
        const course = await readCourse(redis, team.slug);
        const base = { id: team.id, name: team.name, slug: team.slug, course: course?.title ?? "", size: team.members.length, leader: team.leader === me.email, cert: team.cert ?? null };
        if (team.leader !== me.email) return json(base);
        const rows = await redis(team.members.flatMap((email) => [["GET", `${K}m:${email}`], ["GET", progressKey(team.slug, email)]]));
        const ids = course?.lessons.map((l) => l.id) ?? [];
        const members = team.members.map((email, i) => {
          const m = parse<Member>(rows[i * 2]);
          const p = parse<Progress>(rows[i * 2 + 1]) ?? { done: [] };
          const done = ids.filter((id) => p.done.includes(id)).length;
          return { name: m?.name ?? "A member", done, total: ids.length, finished: !!p.cert };
        });
        const invites = parse<Invite[]>((await redis([["GET", `${K}tinv:${team.id}`]]))[0]) ?? [];
        return json({ ...base, code: team.code, members, invites: invites.map((x) => ({ email: x.email, at: x.at, joined: team.members.includes(x.email), nudged: !!x.nudged })) });
      }
      return fail("Method not allowed.", 405);
    }

    if (req.method !== "POST") return fail("Method not allowed.", 405);
    let b: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (raw.length > 12_000) return fail("That's too long.", 413);
      b = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }

    if (action === "team-create") {
      const course = await readCourse(redis, str(b.slug, 40));
      if (!course?.published) return fail("No such course.", 404);
      const name = str(b.name, 80);
      if (name.length < 2) return fail("Give your team a name.");
      const [ids] = (await redis([["SMEMBERS", `${K}teams:${me.email}`]])) as string[][];
      const led = ids?.length ? (await redis(ids.map((id) => ["GET", `${K}team:${id}`]))).map((r) => parse<Team>(r)).filter((x) => x?.leader === me.email).length : 0;
      if (led >= MAX_LED) return fail(`You can lead up to ${MAX_LED} teams.`);
      const team: Team = { id: random(8), name, slug: course.slug, code: random(5), leader: me.email, members: [me.email], at: now() };
      await redis([
        ["SET", `${K}team:${team.id}`, JSON.stringify(team)], ["SET", `${K}teamcode:${team.code}`, team.id],
        ["SADD", `${K}teams:${me.email}`, team.id], ["SADD", `${K}teamsall`, team.id], ...startCmds(course.slug, me.email),
      ]);
      return json({ id: team.id, code: team.code });
    }

    if (action === "team-invite") {
      const team = await getTeam(str(b.id, 32));
      if (!team || team.leader !== me.email) return fail("No such team.", 404);
      const invites = parse<Invite[]>((await redis([["GET", `${K}tinv:${team.id}`]]))[0]) ?? [];
      const list = [...new Set(str(b.emails, 10_000).toLowerCase().split(/[\s,;]+/).filter((e) => EMAIL.test(e)))]
        .filter((e) => !team.members.includes(e) && !invites.some((x) => x.email === e)).slice(0, 50);
      if (!list.length) return json({ sent: 0 });
      if (!(await ctx.limit("community-team-invite", req, 4, 86_400))) return fail("You've sent a lot of invites today. Try again tomorrow.", 429);
      const course = await readCourse(redis, team.slug);
      for (const email of list) {
        await ctx.send(email, `${me.name} invited you to "${team.name}"`, mailWrap(`<p>Hi,</p><p>${esc(me.name)} invited you to take a free course together: <strong>${esc(course?.title ?? team.name)}</strong>, with the team "${esc(team.name)}".</p><p><a href="${esc(inviteUrl(url.origin, team))}">Join the team and start</a>. It's free and needs no password.</p>`));
        invites.push({ email, at: now() });
      }
      await redis([["SET", `${K}tinv:${team.id}`, JSON.stringify(invites.slice(-500))], ["SADD", `${K}tinvs`, team.id]]);
      return json({ sent: list.length });
    }

    // team-join
    const code = str(b.code, 20);
    const [id] = /^[a-f0-9]{6,20}$/.test(code) ? await redis([["GET", `${K}teamcode:${code}`]]) : [null];
    const team = typeof id === "string" ? await getTeam(id) : null;
    if (!team) return fail("That invite link doesn't work any more. Ask your team leader for a new one.", 404);
    if (!team.members.includes(me.email)) {
      if (team.members.length >= MAX_MEMBERS) return fail("This team is full.");
      team.members.push(me.email);
      await redis([["SET", `${K}team:${team.id}`, JSON.stringify(team)], ["SADD", `${K}teams:${me.email}`, team.id], ...startCmds(team.slug, me.email)]);
      await notify(redis, team.leader, { kind: "team", text: `${me.name} joined your team "${team.name}"`, href: `/courses/${team.slug}` }, random(8), now());
    }
    return json({ id: team.id, slug: team.slug });
  };
}
