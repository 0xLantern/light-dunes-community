// Projects: what hackathon teams built and the roles they need filled. The owner
// creates a project and names up to three co-leads; leads edit their own
// project and roles; members offer to help and the offer goes straight to the
// leads. Keys, under community:v1:
//   projects                     list of project ids, newest first
//   project:<id>                 JSON Project
//   projhelp:<projectId>:<role>  set of member emails who offered on that role
//   projupd:<id>                 list of JSON {id, text, by, at} progress notes, newest first, the newest 20
//   projfollow:<id>              set of member emails following the project
import { K, notify, type Deps, type Member } from "./_community.js";

type Ctx = Deps & {
  member: (req: Request) => Promise<Member | null>;
  isOwner: (req: Request) => Promise<boolean>;
  /** The owner's own member account acts as a lead on every project. */
  ownerEmail?: string;
};
export type Status = "prototype" | "testing" | "live" | "paused";
export type Link = { label: string; url: string };
export type TeamMember = { name: string; role: string; lead?: boolean };
export type Role = { id: string; title: string; detail: string; skills: string[]; at: number; closed?: boolean };
export type Project = {
  id: string; name: string; pitch: string; detail: string; status: Status;
  links: Link[]; leads: string[]; team: TeamMember[]; roles: Role[];
  at: number; updatedAt: number;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => json({ error: message }, status);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Trimmed, lower-cased, de-duplicated lead emails; null when one is malformed or there are more than 3. */
export function emails(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const list = [...new Set(v.map((e) => (typeof e === "string" ? e.trim().toLowerCase() : "")).filter(Boolean))];
  return list.length <= 3 && list.every((e) => EMAIL.test(e) && e.length <= 254) ? list : null;
}

const OWNER = new Set(["projects-admin", "project-create", "project-leads", "project-delete"]);
const MEMBER = new Set(["projects", "project"]);
const LEAD = new Set(["project-save", "role-save", "role-close", "project-update"]);
const FOLLOW = "project-follow";
/** Public, signed out: live or testing projects only, with no team names or roles. */
const SHOWCASE = "showcase";
const OFFER = "project-offer";
const STATUSES: Status[] = ["prototype", "testing", "live", "paused"];
const skillsOf = (v: unknown) => (Array.isArray(v) ? v.map((s) => text(s, 30)).filter(Boolean).slice(0, 8) : []);

/** The editable fields of a project-save body, or an error message. */
function editable(b: Record<string, unknown>): Pick<Project, "pitch" | "detail" | "status" | "links" | "team"> | string {
  const status = b.status as Status;
  if (!STATUSES.includes(status)) return "Pick a status.";
  const rawLinks = Array.isArray(b.links) ? b.links : [];
  if (rawLinks.length > 5) return "Up to 5 links.";
  const links: Link[] = [];
  for (const l of rawLinks as Record<string, unknown>[]) {
    const url = text(l?.url, 500);
    let ok = false;
    try { ok = new URL(url).protocol === "https:"; } catch { /* not a URL */ }
    if (!ok) return "Links must start with https://";
    links.push({ label: text(l?.label, 40) || url, url });
  }
  const rawTeam = Array.isArray(b.team) ? b.team : [];
  if (rawTeam.length > 12) return "Up to 12 team members.";
  const team = (rawTeam as Record<string, unknown>[])
    .map((m) => ({ name: text(m?.name, 60), role: text(m?.role, 40), ...(m?.lead === true ? { lead: true } : {}) }))
    .filter((m) => m.name);
  return { pitch: text(b.pitch, 140), detail: text(b.detail, 3000), status, links, team };
}

export function createProjectActions(ctx: Ctx) {
  const now = ctx.now ?? Date.now;
  const random = ctx.random ?? randomHex;
  const { redis } = ctx;
  const parse = <T>(raw: unknown): T | null => (typeof raw === "string" ? (JSON.parse(raw) as T) : null);
  const key = (id: string) => `${K}project:${id}`;
  const helpKey = (id: string, roleId: string) => `${K}projhelp:${id}:${roleId}`;
  const updKey = (id: string) => `${K}projupd:${id}`;
  const followKey = (id: string) => `${K}projfollow:${id}`;
  const owner = ctx.ownerEmail?.trim().toLowerCase();
  /** A lead of this project, or the owner's own member account. */
  const isLead = (p: Project, email: string) => {
    const e = email.trim().toLowerCase();
    return p.leads.includes(e) || (!!owner && e === owner);
  };
  const pageUrl = (req: Request, id: string) => `${new URL(req.url).origin}/workspace/projects/${id}`;

  async function body(req: Request): Promise<Record<string, unknown> | Response> {
    if (req.method !== "POST") return fail("Method not allowed.", 405);
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) return fail("Send JSON.", 415);
    try {
      const raw = await req.text();
      // Larger than Needs' 5,000: a full project-save carries detail, team and links.
      if (raw.length > 10_000) return fail("That's too long.", 413);
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fail("Send JSON.");
    }
  }

  const load = async (id: string) => parse<Project>((await redis([["GET", key(id)]]))[0]);
  const save = (p: Project) => redis([["SET", key(p.id), JSON.stringify(p)]]);
  async function all(): Promise<Project[]> {
    const [ids] = await redis([["LRANGE", `${K}projects`, 0, -1]]);
    const list = (ids as string[]) ?? [];
    const raws = list.length ? await redis(list.map((id) => ["GET", key(id)])) : [];
    return raws.map((r) => parse<Project>(r)).filter((p): p is Project => p !== null);
  }
  /** Each role's offers as { email, name }, names from the member records. */
  async function offers(p: Project) {
    const sets = (p.roles.length ? await redis(p.roles.map((r) => ["SMEMBERS", helpKey(p.id, r.id)])) : []) as string[][];
    const unique = [...new Set(sets.flat())];
    const members = unique.length ? await redis(unique.map((e) => ["GET", `${K}m:${e}`])) : [];
    const names = new Map(unique.map((e, i) => [e, parse<Member>(members[i])?.name ?? e]));
    return p.roles.map((r, i) => ({ ...r, offers: sets[i].map((email) => ({ email, name: names.get(email) ?? email })) }));
  }
  async function welcome(req: Request, p: Project, leads: string[]) {
    // Best effort: a lead also finds out by signing in and seeing "Edit project".
    for (const to of leads) {
      await ctx.send(
        to,
        `You lead ${p.name} on Light Dunes`,
        `<p>You've been made a lead of "${esc(p.name)}" on Light Dunes.</p><p>Sign in with this email address to edit the project and its roles: <a href="${esc(pageUrl(req, p.id))}">${esc(pageUrl(req, p.id))}</a></p>`,
      );
    }
  }

  return async function projectActions(req: Request, action: string): Promise<Response | null> {
    if (!OWNER.has(action) && !MEMBER.has(action) && !LEAD.has(action) && action !== OFFER && action !== FOLLOW && action !== SHOWCASE) return null;

    if (action === SHOWCASE) {
      if (req.method !== "GET") return fail("Method not allowed.", 405);
      const items = (await all()).filter((p) => p.status === "live" || p.status === "testing")
        .map(({ id, name, pitch, status, links }) => ({ id, name, pitch, status, links }));
      return new Response(JSON.stringify({ items }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" } });
    }

    if (OWNER.has(action)) {
      if (!(await ctx.isOwner(req))) return fail("Not allowed.", 401);
      if (action === "projects-admin") {
        const list = await all();
        return json({ items: await Promise.all(list.map(async (p) => ({ ...p, roles: await offers(p) }))) });
      }
      const b = await body(req);
      if (b instanceof Response) return b;
      if (action === "project-create") {
        const name = text(b.name, 60);
        if (!name) return fail("Give the project a name.");
        const leads = emails(b.leads ?? []);
        if (!leads) return fail("Give up to 3 valid lead emails.");
        const at = now();
        const p: Project = { id: random(8), name, pitch: "", detail: "", status: "prototype", links: [], leads, team: [], roles: [], at, updatedAt: at };
        await redis([["SET", key(p.id), JSON.stringify(p)], ["LPUSH", `${K}projects`, p.id]]);
        await welcome(req, p, leads);
        return json({ id: p.id });
      }
      const id = text(b.id, 40);
      const p = await load(id);
      if (!p) return fail("No such project.", 404);
      if (action === "project-leads") {
        const leads = emails(b.leads);
        if (!leads) return fail("Give up to 3 valid lead emails.");
        const added = leads.filter((e) => !p.leads.includes(e));
        const next = { ...p, leads, updatedAt: now() };
        await save(next);
        await welcome(req, next, added);
        return json({ ok: true });
      }
      // project-delete: the record, its place in the list, and every role's offers.
      await redis([["DEL", key(id)], ["LREM", `${K}projects`, 0, id], ["DEL", updKey(id)], ["DEL", followKey(id)], ...p.roles.map((r) => ["DEL", helpKey(id, r.id)])]);
      return json({ ok: true });
    }

    const me = await ctx.member(req);
    if (!me) return fail("Sign in first.", 401);

    if (LEAD.has(action)) {
      const b = await body(req);
      if (b instanceof Response) return b;
      const p = await load(text(b.id, 40));
      if (!p) return fail("No such project.", 404);
      if (!isLead(p, me.email)) return fail("Only this project's leads can do that.", 403);
      // Re-read just before writing, so an owner's lead change or delete in between is never undone.
      // shortcut: one round trip of race remains; move leads to their own key if co-leads ever clash.
      const write = async (next: Project, extra: Parameters<typeof redis>[0] = []): Promise<Response | null> => {
        const fresh = await load(p.id);
        if (!fresh) return fail("No such project.", 404);
        if (!isLead(fresh, me.email)) return fail("Only this project's leads can do that.", 403);
        await redis([["SET", key(p.id), JSON.stringify({ ...next, leads: fresh.leads })], ...extra]);
        return null;
      };
      if (action === "project-update") {
        const note = text(b.text, 501);
        if (!note || note.length > 500) return fail("Write a short update, up to 500 characters.");
        const u = { id: random(6), text: note, by: me.name, at: now() };
        await redis([["LPUSH", updKey(p.id), JSON.stringify(u)], ["LTRIM", updKey(p.id), 0, 19]]);
        const [fans] = await redis([["SMEMBERS", followKey(p.id)]]);
        for (const email of ((fans as string[]) ?? []).filter((e) => e !== me.email)) {
          await notify(redis, email, { kind: "project", text: `${p.name} posted an update`, href: `/workspace/projects/${p.id}` }, random(8), u.at);
        }
        return json({ id: u.id });
      }
      if (action === "project-save") {
        const fields = editable(b);
        if (typeof fields === "string") return fail(fields);
        return (await write({ ...p, ...fields, updatedAt: now() })) ?? json({ ok: true });
      }
      if (action === "role-save") {
        const r = (b.role ?? {}) as Record<string, unknown>;
        const title = text(r.title, 120);
        if (!title) return fail("Give the role a title.");
        const fields = { title, detail: text(r.detail, 1000), skills: skillsOf(r.skills) };
        const roleId = text(r.id, 40);
        if (roleId) {
          // Closed roles stay closed: a lead posts a new one instead.
          const i = p.roles.findIndex((x) => x.id === roleId && !x.closed);
          if (i < 0) return fail("No such open role.", 404);
          const roles = p.roles.map((x, j) => (j === i ? { ...x, ...fields } : x));
          return (await write({ ...p, roles, updatedAt: now() })) ?? json({ roleId });
        }
        if (p.roles.filter((x) => !x.closed).length >= 10) return fail("Up to 10 open roles. Close one first.");
        const role: Role = { id: random(6), ...fields, at: now() };
        return (await write({ ...p, roles: [...p.roles, role], updatedAt: now() })) ?? json({ roleId: role.id });
      }
      // role-close: a filled role forgets who offered, as a closed need does.
      const roleId = text(b.roleId, 40);
      if (!p.roles.some((x) => x.id === roleId && !x.closed)) return fail("No such open role.", 404);
      const roles = p.roles.map((x) => (x.id === roleId ? { ...x, closed: true } : x));
      return (await write({ ...p, roles, updatedAt: now() }, [["DEL", helpKey(p.id, roleId)]])) ?? json({ ok: true });
    }

    if (action === FOLLOW) {
      const b = await body(req);
      if (b instanceof Response) return b;
      const p = await load(text(b.id, 40));
      if (!p) return fail("No such project.", 404);
      const [had] = await redis([["SISMEMBER", followKey(p.id), me.email]]);
      await redis([[had ? "SREM" : "SADD", followKey(p.id), me.email]]);
      return json({ following: !had });
    }

    if (action === OFFER) {
      const b = await body(req);
      if (b instanceof Response) return b;
      const p = await load(text(b.id, 40));
      const role = p?.roles.find((r) => r.id === text(b.roleId, 40) && !r.closed);
      if (!p || !role) return fail("That role is no longer open.", 404);
      const set = helpKey(p.id, role.id);
      const [had] = await redis([["SISMEMBER", set, me.email]]);
      if (had) {
        await redis([["SREM", set, me.email]]);
        return json({ mine: false });
      }
      // Each offer emails every lead; withdrawing above is never limited.
      if (!(await ctx.limit("community-project-offer", req, 20, 86400))) return fail("You've offered a lot today. Try again tomorrow.", 429);
      await redis([["SADD", set, me.email]]);
      const url = esc(pageUrl(req, p.id));
      // Best effort: the offer shows on the leads' project page either way.
      for (const to of p.leads) {
        await ctx.send(
          to,
          `Offer to help: ${role.title} (${p.name})`,
          `<p>${esc(me.name)} (${esc(me.email)}) offered to help with "${esc(role.title)}" on ${esc(p.name)}.</p><p>Reply to them directly, and see everyone who offered on the project page: <a href="${url}">${url}</a></p>`,
        );
      }
      return json({ mine: true });
    }

    if (req.method !== "GET") return fail("Method not allowed.", 405);

    if (action === "projects") {
      const items = (await all()).map(({ id, name, pitch, status, team, roles }) => ({
        id, name, pitch, status, team, openRoles: roles.filter((r) => !r.closed).length,
      }));
      return json({ items });
    }

    // project
    const p = await load(text(new URL(req.url).searchParams.get("id"), 40));
    if (!p) return fail("No such project.", 404);
    const { leads: _leads, ...base } = p;
    const [upd, following, followers] = (await redis([["LRANGE", updKey(p.id), 0, -1], ["SISMEMBER", followKey(p.id), me.email], ["SCARD", followKey(p.id)]])) as [string[], number, number];
    const shown = { ...base, updates: (upd ?? []).map((r) => JSON.parse(r) as { id: string; text: string; by: string; at: number }), following: !!following, followers };
    if (isLead(p, me.email)) {
      // Leads see every role, closed ones too, and who offered on each.
      const roles = (await offers(p)).map((r) => ({ ...r, helpers: r.offers.length, mine: r.offers.some((o) => o.email === me.email) }));
      return json({ project: { ...shown, roles }, isLead: true });
    }
    const open = p.roles.filter((r) => !r.closed);
    const sets = (open.length ? await redis(open.map((r) => ["SMEMBERS", helpKey(p.id, r.id)])) : []) as string[][];
    // Members see how many offered on each role, never who.
    return json({ project: { ...shown, roles: open.map((r, i) => ({ ...r, helpers: sets[i].length, mine: sets[i].includes(me.email) })) }, isLead: false });
  };
}
