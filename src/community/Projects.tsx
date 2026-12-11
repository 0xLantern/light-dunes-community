import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ApiError, get, post } from "./api";
import { go } from "./router";
import { SaveButton } from "./Find";

type Status = "prototype" | "testing" | "live" | "paused";
type Link = { label: string; url: string };
type TeamMember = { name: string; role: string; lead?: boolean };
type Offer = { email: string; name: string };
type Role = { id: string; title: string; detail: string; skills: string[]; at: number; closed?: boolean; helpers: number; mine: boolean; offers?: Offer[] };
type Update = { id: string; text: string; by: string; at: number };
export type ProjectView = { id: string; name: string; pitch: string; detail: string; status: Status; links: Link[]; team: TeamMember[]; roles: Role[]; updates?: Update[]; following?: boolean; followers?: number };
type Summary = { id: string; name: string; pitch: string; status: Status; team: TeamMember[]; openRoles: number };

export const STATUS: Record<Status, string> = { prototype: "Prototype", testing: "Testing", live: "Live", paused: "Paused" };
const pill = "rounded-full border border-line bg-canvas-sunk px-2.5 py-0.5 text-xs font-semibold text-accent";
const quiet = "inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline";
const leadNames = (team: TeamMember[]) => team.filter((m) => m.lead).map((m) => m.name).join(", ");
const roleCount = (n: number) => (n === 1 ? "1 open role" : `${n} open roles`);
export const helperText = (n: number) => (n === 0 ? "No one has offered yet" : n === 1 ? "1 person offered" : `${n} people offered`);

/** The hackathon projects and their open roles (api/_projects.ts). */
export default function Projects() {
  const [items, setItems] = useState<Summary[] | null>(null);
  useEffect(() => {
    get<{ items: Summary[] }>("projects").then((d) => setItems([...d.items].sort((a, b) => b.openRoles - a.openRoles)), () => setItems([]));
  }, []);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Projects</h1>
      <p className="text-[15px] text-muted">What hackathon teams built, and where they need a hand next.</p>
      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-muted">No projects yet.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((p) => (
            <li key={p.id}>
              <a
                href={`/workspace/projects/${p.id}`}
                onClick={(e) => { e.preventDefault(); go(`/workspace/projects/${p.id}`); }}
                className="block space-y-2 rounded-card border border-line bg-panel p-4 hover:border-accent"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-xl font-semibold text-fg">{p.name}</h2>
                  <span className={pill}>{STATUS[p.status]}</span>
                </div>
                {p.pitch && <p className="text-[15px] text-fg-soft">{p.pitch}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-fg-faint">{leadNames(p.team) && `Led by ${leadNames(p.team)}`}</span>
                  <span className="font-semibold text-accent">{roleCount(p.openRoles)} →</span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const field = "w-full rounded-card border border-line bg-canvas px-3 py-2 text-[15px] text-fg";
const primary = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const secondary = "rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-fg-soft hover:border-accent";

/** Runs a lead action, then reloads the project; errors go to the page's alert line. */
type Act = (action: string, body: Record<string, unknown>) => Promise<boolean>;

/** The lead's form for pitch, detail, status, links and team (project-save). */
function EditProject({ p, act, onDone }: { p: ProjectView; act: Act; onDone: () => void }) {
  const [pitch, setPitch] = useState(p.pitch);
  const [detail, setDetail] = useState(p.detail);
  const [status, setStatus] = useState<Status>(p.status);
  const [links, setLinks] = useState<Link[]>(p.links);
  const [team, setTeam] = useState<TeamMember[]>(p.team);
  const [busy, setBusy] = useState(false);
  const setLink = (i: number, l: Partial<Link>) => setLinks(links.map((x, j) => (j === i ? { ...x, ...l } : x)));
  const setMember = (i: number, m: Partial<TeamMember>) => setTeam(team.map((x, j) => (j === i ? { ...x, ...m } : x)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const links2 = links.filter((l) => l.url.trim());
    if (await act("project-save", { id: p.id, pitch, detail, status, links: links2, team: team.filter((m) => m.name.trim()) })) onDone();
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-card border border-dashed border-accent bg-panel p-4">
      <label className="block space-y-1 text-sm font-semibold text-fg">One-line pitch
        <input className={field} maxLength={140} value={pitch} onChange={(e) => setPitch(e.target.value)} />
      </label>
      <label className="block space-y-1 text-sm font-semibold text-fg">About the project
        <textarea className={field} rows={5} maxLength={3000} value={detail} onChange={(e) => setDetail(e.target.value)} />
      </label>
      <label className="block space-y-1 text-sm font-semibold text-fg">Status
        <select className={field} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
        </select>
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-fg">Links (https only, up to 5)</legend>
        {links.map((l, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <input className={`${field} sm:w-40`} placeholder="Label" maxLength={40} value={l.label} onChange={(e) => setLink(i, { label: e.target.value })} aria-label="Link label" />
            <input className={`${field} min-w-0 flex-1`} placeholder="https://" value={l.url} onChange={(e) => setLink(i, { url: e.target.value })} aria-label="Link URL" />
            <button type="button" className={secondary} onClick={() => setLinks(links.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        {links.length < 5 && <button type="button" className={secondary} onClick={() => setLinks([...links, { label: "", url: "" }])}>Add link</button>}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-fg">Team (up to 12)</legend>
        {team.map((m, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input className={`${field} min-w-0 flex-1`} placeholder="Name" maxLength={60} value={m.name} onChange={(e) => setMember(i, { name: e.target.value })} aria-label="Name" />
            <input className={`${field} sm:w-40`} placeholder="Role" maxLength={40} value={m.role} onChange={(e) => setMember(i, { role: e.target.value })} aria-label="Role" />
            <label className="flex items-center gap-1 text-sm text-fg-soft">
              <input type="checkbox" checked={!!m.lead} onChange={(e) => setMember(i, { lead: e.target.checked })} /> Lead
            </label>
            <button type="button" className={secondary} onClick={() => setTeam(team.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        {team.length < 12 && <button type="button" className={secondary} onClick={() => setTeam([...team, { name: "", role: "" }])}>Add person</button>}
      </fieldset>
      <div className="flex gap-2">
        <button className={primary} disabled={busy}>Save project</button>
        <button type="button" className={secondary} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

/** Add a role (no role) or edit one (role-save). */
function RoleForm({ projectId, role, act, onDone }: { projectId: string; role?: Role; act: Act; onDone: () => void }) {
  const [title, setTitle] = useState(role?.title ?? "");
  const [detail, setDetail] = useState(role?.detail ?? "");
  const [skills, setSkills] = useState(role?.skills.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const body = { id: projectId, role: { ...(role ? { id: role.id } : {}), title, detail, skills: skills.split(",").map((s) => s.trim()) } };
    if (await act("role-save", body)) onDone();
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="space-y-2 rounded-card border border-dashed border-accent bg-panel p-4">
      <input className={field} placeholder="Role title" maxLength={120} required value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Role title" />
      <textarea className={field} rows={3} placeholder="What the role involves" maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} aria-label="Role detail" />
      <input className={field} placeholder="Skills, comma-separated" value={skills} onChange={(e) => setSkills(e.target.value)} aria-label="Skills" />
      <div className="flex gap-2">
        <button className={primary} disabled={busy}>{role ? "Save role" : "Add role"}</button>
        <button type="button" className={secondary} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

/** Under each open role, for leads: who offered, edit, and close with an on-page confirm. */
function RoleLeadTools({ projectId, role, act }: { projectId: string; role: Role; act: Act }) {
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
  if (editing) return <RoleForm projectId={projectId} role={role} act={act} onDone={() => setEditing(false)} />;
  return (
    <div className="space-y-2 rounded-card border border-dashed border-accent p-3 text-sm">
      {(role.offers ?? []).length > 0 ? (
        <ul className="space-y-1">
          {(role.offers ?? []).map((o) => <li key={o.email} className="text-fg">{o.name} · <a className="text-accent hover:underline" href={`mailto:${o.email}`}>{o.email}</a></li>)}
        </ul>
      ) : <p className="text-fg-faint">No offers yet.</p>}
      {closing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-fg">Close it? Who offered will be forgotten.</span>
          <button type="button" className={primary} onClick={() => void act("role-close", { id: projectId, roleId: role.id })}>Close role</button>
          <button type="button" className={secondary} onClick={() => setClosing(false)}>Keep it open</button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button type="button" className={secondary} onClick={() => setEditing(true)}>Edit</button>
          <button type="button" className={secondary} onClick={() => setClosing(true)}>Close role</button>
        </div>
      )}
    </div>
  );
}

/** One project at /workspace/projects/<id>: what it is, the team, and the open roles. */
export function ProjectPage({ id }: { id: string }) {
  const [data, setData] = useState<{ project: ProjectView; isLead: boolean } | null | "gone">(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    get<{ project: ProjectView; isLead: boolean }>("project", { id }).then(setData, (e) => setData(e instanceof ApiError && e.status === 404 ? "gone" : null));
  }, [id]);
  useEffect(load, [load]);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);

  const act: Act = async (action, body) => {
    setError("");
    try {
      await post(action, body);
      load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      return false;
    }
  };

  async function offer(r: Role) {
    setError("");
    try {
      const { mine } = await post<{ mine: boolean }>("project-offer", { id, roleId: r.id });
      setData((d) => d && d !== "gone" ? { ...d, project: { ...d.project, roles: d.project.roles.map((x) => (x.id === r.id ? { ...x, mine, helpers: x.helpers + (mine ? 1 : -1) } : x)) } } : d);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
  }

  const back = (
    <a href="/workspace/projects" onClick={(e) => { e.preventDefault(); go("/workspace/projects"); }} className={quiet}>
      <ArrowLeft size={16} aria-hidden /> All projects
    </a>
  );
  if (data === "gone") return <div className="space-y-3">{back}<p className="text-[15px] text-muted">That project isn't here any more.</p></div>;
  if (data === null) return <div className="space-y-3">{back}<p className="text-sm text-fg-faint" role="status">Loading…</p></div>;

  const { project: p, isLead } = data;
  const team = [...p.team].sort((a, b) => Number(!!b.lead) - Number(!!a.lead));
  const open = p.roles.filter((r) => !r.closed);
  const closed = p.roles.filter((r) => r.closed);

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-3xl font-semibold text-fg">{p.name}</h1>
        <div className="flex items-center gap-3">
          <button type="button" aria-pressed={!!p.following} className={secondary} onClick={() => void act("project-follow", { id: p.id })}>
            {p.following ? "Following ✓" : "Follow"}
          </button>
          <SaveButton kind="project" id={p.id} title={p.name} href={`/workspace/projects/${p.id}`} />
          <span className={pill}>{STATUS[p.status]}</span>
        </div>
      </div>
      {p.pitch && <p className="text-[17px] text-fg-soft">{p.pitch}</p>}
      {p.detail && <p className="whitespace-pre-line text-[15px] text-fg">{p.detail}</p>}
      {p.links.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Links">
          {p.links.map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noopener noreferrer" className={quiet}>{l.label}</a></li>)}
        </ul>
      )}
      {isLead && (editing ? <EditProject p={p} act={act} onDone={() => setEditing(false)} /> : (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-dashed border-accent bg-panel px-4 py-3 text-sm">
          <span className="text-fg"><strong>You lead this project.</strong> Edit what it is, its team and its roles.</span>
          <button type="button" className={secondary} onClick={() => setEditing(true)}>Edit project</button>
        </div>
      ))}

      <Updates p={p} isLead={isLead} act={act} />

      {team.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-xl font-semibold text-fg">Team</h2>
          <ul className="flex flex-wrap gap-2">
            {team.map((m, i) => (
              <li key={`${m.name}-${i}`} className="rounded-card border border-line bg-panel px-3 py-2 text-sm">
                <span className="font-semibold text-fg">{m.name}</span>
                {m.role && <span className="text-fg-soft"> · {m.role}</span>}
                {m.lead && <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-on-accent">Lead</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold text-fg">Open roles</h2>
        <p className="text-sm text-fg-soft">When you offer, your name and email go to the project leads.</p>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        {open.length === 0 ? (
          <p className="text-[15px] text-muted">No open roles right now.</p>
        ) : (
          <ul className="space-y-3">
            {open.map((r) => (
              <li key={r.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
                <h3 className="font-display text-lg font-semibold text-fg">{r.title}</h3>
                {r.detail && <p className="whitespace-pre-line text-[15px] text-fg">{r.detail}</p>}
                {r.skills.length > 0 && (
                  <ul className="flex flex-wrap gap-2" aria-label="Skills needed">
                    {r.skills.map((s) => <li key={s} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-fg-soft">{s}</li>)}
                  </ul>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    aria-pressed={r.mine}
                    onClick={() => void offer(r)}
                    className={r.mine ? "rounded-full border border-accent px-4 py-2 text-sm font-semibold text-accent" : "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110"}
                  >
                    {r.mine ? "You offered. Withdraw?" : "I can help"}
                  </button>
                  <span className="text-sm text-fg-faint">{helperText(r.helpers)}</span>
                </div>
                {isLead && <RoleLeadTools projectId={p.id} role={r} act={act} />}
              </li>
            ))}
          </ul>
        )}
        {isLead && (adding ? <RoleForm projectId={p.id} act={act} onDone={() => setAdding(false)} /> : (
          <button type="button" className={secondary} onClick={() => setAdding(true)}>Add role</button>
        ))}
      </section>

      {isLead && closed.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-lg font-semibold text-fg-soft">Closed roles</h2>
          <ul className="space-y-1 text-sm text-fg-faint">
            {closed.map((r) => <li key={r.id}>{r.title}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Progress notes from the leads; followers hear about each one (api/_projects.ts). */
function Updates({ p, isLead, act }: { p: ProjectView; isLead: boolean; act: Act }) {
  const [text, setText] = useState("");
  const updates = p.updates ?? [];
  if (!isLead && updates.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby="updates-h">
      <h2 id="updates-h" className="font-display text-xl font-semibold text-fg">Updates</h2>
      {isLead && (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void act("project-update", { id: p.id, text }).then((ok) => ok && setText("")); }}>
          <label className="sr-only" htmlFor="upd-text">Post an update</label>
          <input id="upd-text" required maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="What's new? Followers get a notification."
            className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg" />
          <button type="submit" className={secondary}>Post update</button>
        </form>
      )}
      <ul className="space-y-2">
        {updates.map((u) => (
          <li key={u.id} className="rounded-card border border-line bg-panel px-4 py-3 text-[15px] text-fg">
            <p className="whitespace-pre-line">{u.text}</p>
            <p className="text-xs text-fg-faint">{u.by} · {new Date(u.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
