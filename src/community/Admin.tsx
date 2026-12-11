import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CoursesAdmin, OpenDatesAdmin, OutreachAdmin, TestimonialsAdmin, WorkshopContentAdmin, WorkshopRequests } from "./AdminCourses";
import { DealsAdmin } from "./AdminDeals";
import { CalendarAdmin, InvoiceSettingsAdmin, OpsAdmin, PathsAdmin, QuizReportAdmin, ReviewsAdmin, SessionsAdmin, StudioAdmin, WaitlistAdmin } from "./AdminHosting";

type Pending = { id: string; lesson: string; name: string; email: string; text: string; at: number };

const API = "/api/community";
const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60";

/**
 * The owner's queue of members' questions, at /lessons/admin (unlisted, noindex).
 * Signs in with the Admin password, kept only for this tab.
 */
/** The owner's page at /admin, behind OWNER_PASSWORD (see api/community.ts). */
export default function Admin() {
  const [secret, setSecret] = useState(() => (typeof sessionStorage === "undefined" ? "" : sessionStorage.getItem("hack_owner") ?? ""));
  const [pending, setPending] = useState<Pending[] | null>(null);
  const [error, setError] = useState("");

  async function load(pw = secret) {
    setError("");
    const res = await fetch(`${API}?action=pending`, { headers: { authorization: `Bearer ${pw}` } });
    if (!res.ok) {
      setPending(null);
      setError(res.status === 401 ? "Wrong password." : "Couldn't load the questions.");
      return;
    }
    try { sessionStorage.setItem("hack_owner", pw); } catch { /* the tab just won't remember it */ }
    setPending(((await res.json()) as { questions: Pending[] }).questions);
  }


  if (pending === null) {
    return (
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void load(); }} className="mx-auto max-w-sm space-y-3 py-16">
        <h1 className="font-display text-2xl font-semibold text-fg">Community admin</h1>
        <label htmlFor="owner-pw" className="block text-sm font-semibold text-fg">HQ password</label>
        <input id="owner-pw" type="password" autoComplete="current-password" value={secret} onChange={(e) => setSecret(e.target.value)} className={field} />
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button type="submit" className={button}>Open</button>
      </form>
    );
  }

  return (
    <div className="mx-auto max-w-prose space-y-6 py-12">
      <h1 className="font-display text-2xl font-semibold text-fg">Community admin</h1>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <ActivityChart secret={secret} />
      <MembersAdmin secret={secret} />
      <WorkshopRequests secret={secret} />
      <CalendarAdmin secret={secret} />
      <CoursesAdmin secret={secret} />
      <QuizReportAdmin secret={secret} />
      <ReviewsAdmin secret={secret} />
      <PathsAdmin secret={secret} />
      <TestimonialsAdmin secret={secret} />
      <WorkshopContentAdmin secret={secret} />
      <OpenDatesAdmin secret={secret} />
      <WaitlistAdmin secret={secret} />
      <SessionsAdmin secret={secret} />
      <InvoiceSettingsAdmin secret={secret} />
      <DealsAdmin secret={secret} />
      <OpsAdmin secret={secret} />
      <StudioAdmin secret={secret} />
      <OutreachAdmin secret={secret} />
      <Announcements secret={secret} />
      <SkillsAdmin secret={secret} />
      <NeedsAdmin secret={secret} />
      <ProjectsAdmin secret={secret} />
      <FeedModeration secret={secret} />
      <ChatModeration secret={secret} />
      <ProRequests secret={secret} />
      <ItemReports secret={secret} />
      <DmReports secret={secret} />
      <DigestSend secret={secret} />
      <AuditLog secret={secret} />
    </div>
  );
}

type Report = { kind: "post" | "comment"; id: string; text: string; count: number; reason: string };
type FeedPost = { id: string; text: string; name: string; at: number; pinned: boolean };

/** Reported posts and comments, and the latest posts to pin or remove (api/_feed.ts). */
function FeedModeration({ secret }: { secret: string }) {
  const [reports, setReports] = useState<Report[]>([]);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [version, setVersion] = useState(0);
  const headers = { authorization: `Bearer ${secret}` };

  useEffect(() => {
    const h = { authorization: `Bearer ${secret}` };
    fetch(`${API}?action=reports`, { headers: h })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: Report[] }>) : null))
      .then((d) => d && setReports(d.items), () => {});
    fetch(`${API}?action=feed`, { headers: h })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: FeedPost[] }>) : null))
      .then((d) => d && setPosts(d.items), () => {});
  }, [secret, version]);

  async function act(action: string, payload: unknown, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    await fetch(`${API}?action=${action}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(payload) });
    setVersion((v) => v + 1);
  }

  return (
    <section className="space-y-4 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Feed</h2>
      <h3 className="font-semibold text-fg">Reported</h3>
      {reports.length === 0 && <p className="text-[15px] text-muted">Nothing reported.</p>}
      {reports.map((r) => (
        <div key={`${r.kind}:${r.id}`} className="space-y-2 rounded-card border border-line bg-panel p-4">
          <p className="text-sm text-fg-faint">{r.kind}, reported by {r.count}{r.reason ? `: ${r.reason}` : ""}</p>
          <p className="whitespace-pre-line text-[15px] text-fg">{r.text}</p>
          <div className="flex gap-3 text-sm">
            <button type="button" className="underline text-red-700" onClick={() => void act(`${r.kind}-delete`, { id: r.id }, `Delete this ${r.kind}?`)}>Delete</button>
            <button type="button" className="underline" onClick={() => void act("report-dismiss", { kind: r.kind, id: r.id })}>Keep it</button>
          </div>
        </div>
      ))}
      <h3 className="font-semibold text-fg">Latest posts</h3>
      {posts.length === 0 && <p className="text-[15px] text-muted">No posts yet.</p>}
      {posts.map((p) => (
        <div key={p.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
          <p className="text-sm text-fg-faint">{p.name} · {new Date(p.at).toLocaleString()}{p.pinned ? " · pinned" : ""}</p>
          <p className="line-clamp-3 whitespace-pre-line text-[15px] text-fg">{p.text}</p>
          <div className="flex gap-3 text-sm">
            <button type="button" className="underline" onClick={() => void act("pin", { id: p.id, pinned: !p.pinned })}>{p.pinned ? "Unpin" : "Pin to top"}</button>
            <button type="button" className="underline text-red-700" onClick={() => void act("post-delete", { id: p.id }, "Delete this post?")}>Delete</button>
          </div>
        </div>
      ))}
    </section>
  );
}

type ChatLine = { id: string; name: string; text: string; image: boolean; at: number; deleted: boolean };

/** The last 50 chat messages, to remove any that break the rules (api/_chat.ts). */
function ChatModeration({ secret }: { secret: string }) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    fetch(`${API}?action=chat`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: ChatLine[] }>) : null))
      .then((d) => d && setLines(d.items.filter((l) => !l.deleted).reverse()), () => {});
  }, [secret, version]);
  async function remove(id: string) {
    if (!window.confirm("Delete this message?")) return;
    await fetch(`${API}?action=chat-delete`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ id }) });
    setVersion((v) => v + 1);
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Chat</h2>
      {lines.length === 0 && <p className="text-[15px] text-muted">No messages.</p>}
      {lines.map((l) => (
        <div key={l.id} className="flex items-start gap-3 rounded-card border border-line bg-panel p-3">
          <p className="min-w-0 flex-1 text-[15px] text-fg">
            <span className="font-semibold">{l.name}</span> <span className="text-xs text-fg-faint">{new Date(l.at).toLocaleString()}</span>
            <br />
            {l.text || (l.image ? "(image)" : "")}
          </p>
          <button type="button" className="text-sm underline text-red-700" onClick={() => void remove(l.id)}>Delete</button>
        </div>
      ))}
    </section>
  );
}

type ProRequest = { id: string; name: string; email: string; months: number; price: number; note: string; at: number };

/** Donations to confirm once they arrive, and the "how to donate" text members see (api/_plans.ts). */
function ProRequests({ secret }: { secret: string }) {
  const [items, setItems] = useState<ProRequest[]>([]);
  const [instructions, setInstructions] = useState("");
  const [saved, setSaved] = useState("");
  const [version, setVersion] = useState(0);
  const auth = { authorization: `Bearer ${secret}` };

  useEffect(() => {
    fetch(`${API}?action=plan-requests`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: ProRequest[]; instructions: string }>) : null))
      .then((d) => {
        if (!d) return;
        setItems(d.items);
        setInstructions(d.instructions);
      }, () => {});
  }, [secret, version]);

  async function act(action: string, payload: unknown, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    await fetch(`${API}?action=${action}`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(payload) });
    setVersion((v) => v + 1);
  }

  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Donations to confirm</h2>
      {items.length === 0 && <p className="text-[15px] text-muted">None waiting.</p>}
      {items.map((r) => (
        <div key={r.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
          <p className="text-[15px] text-fg"><span className="font-semibold">{r.name}</span> ({r.email}) · AED {r.price} · {new Date(r.at).toLocaleString()}</p>
          {r.note && <p className="text-sm text-fg-soft">Note: {r.note}</p>}
          <div className="flex gap-3 text-sm">
            <button type="button" className={button} onClick={() => void act("plan-activate", { id: r.id }, `Did AED ${r.price} arrive? This makes them a Supporter for a year.`)}>Received: confirm</button>
            <button type="button" className="underline text-red-700" onClick={() => void act("plan-reject", { id: r.id }, "Reject this request?")}>Reject</button>
          </div>
        </div>
      ))}
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void act("plan-instructions", { text: instructions }).then(() => setSaved("Saved."));
        }}
        className="space-y-2 rounded-card border border-line bg-panel p-4"
      >
        <label htmlFor="pay-info" className="block text-sm font-semibold text-fg">How to donate (shown on the Support page)</label>
        <textarea id="pay-info" rows={4} maxLength={2000} placeholder="e.g. Bank transfer in AED. Tell us you donated below and we'll email you the account details." value={instructions} onChange={(e) => { setInstructions(e.target.value); setSaved(""); }} className={field} />
        <button type="submit" className={button}>Save</button> {saved && <span className="text-sm text-fg-soft" role="status">{saved}</span>}
      </form>
    </section>
  );
}

type AdminNeed = { id: string; title: string; for: string; detail: string; skills: string[]; closed?: boolean; helpers: { email: string; name: string }[] };

/** Church and ministry needs members can offer to help with, and who has offered (api/_needs.ts). */
function NeedsAdmin({ secret }: { secret: string }) {
  const [items, setItems] = useState<AdminNeed[]>([]);
  const [draft, setDraft] = useState({ title: "", for: "", detail: "", skills: "" });
  const [version, setVersion] = useState(0);
  const auth = { authorization: `Bearer ${secret}`, "content-type": "application/json" };

  useEffect(() => {
    fetch(`${API}?action=needs-admin`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: AdminNeed[] }>) : null))
      .then((d) => { if (d) setItems(d.items); }, () => {});
  }, [secret, version]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const skills = draft.skills.split(",").map((s) => s.trim()).filter(Boolean);
    const res = await fetch(`${API}?action=need-post`, { method: "POST", headers: auth, body: JSON.stringify({ ...draft, skills }) });
    if (res.ok) setDraft({ title: "", for: "", detail: "", skills: "" });
    setVersion((v) => v + 1);
  }

  const [helped, setHelped] = useState<Record<string, string[]>>({});
  async function close(id: string) {
    const credit = helped[id] ?? [];
    if (!window.confirm(`Close this need${credit.length ? ` and credit ${credit.length} helper(s) with points and a thank-you` : ""}? Members will no longer see it, and the list of who offered is deleted.`)) return;
    await fetch(`${API}?action=need-close`, { method: "POST", headers: auth, body: JSON.stringify({ id, helped: credit }) });
    setVersion((v) => v + 1);
  }

  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Needs</h2>
      <form onSubmit={(e) => void save(e)} className="space-y-2 rounded-card border border-line bg-panel p-4">
        <label htmlFor="need-title" className="block text-sm font-semibold text-fg">What is needed</label>
        <input id="need-title" required maxLength={120} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={field} />
        <label htmlFor="need-for" className="block text-sm font-semibold text-fg">Who it is for (members see this, so only what the church has agreed to share)</label>
        <input id="need-for" maxLength={120} value={draft.for} onChange={(e) => setDraft({ ...draft, for: e.target.value })} className={field} />
        <label htmlFor="need-detail" className="block text-sm font-semibold text-fg">Details</label>
        <textarea id="need-detail" rows={3} maxLength={2000} value={draft.detail} onChange={(e) => setDraft({ ...draft, detail: e.target.value })} className={field} />
        <label htmlFor="need-skills" className="block text-sm font-semibold text-fg">Skills, separated by commas</label>
        <input id="need-skills" value={draft.skills} onChange={(e) => setDraft({ ...draft, skills: e.target.value })} className={field} />
        <button type="submit" className={button}>Post need</button>
      </form>
      {items.length === 0 && <p className="text-[15px] text-muted">No needs posted yet.</p>}
      {items.map((n) => (
        <div key={n.id} className="space-y-1 rounded-card border border-line bg-panel p-4">
          <p className="font-semibold text-fg">{n.title}{n.closed && <span className="ml-2 text-sm font-normal text-fg-faint">(closed)</span>}</p>
          {n.for && <p className="text-sm text-fg-soft">For: {n.for}</p>}
          {!n.closed && n.helpers.length === 0 && <p className="text-sm text-fg-soft">No offers yet.</p>}
          {!n.closed && n.helpers.length > 0 && (
            <fieldset className="space-y-1 text-sm text-fg-soft">
              <legend>Offered (tick who actually helped, before closing):</legend>
              {n.helpers.map((h) => (
                <label key={h.email} className="flex items-center gap-2">
                  <input type="checkbox" checked={(helped[n.id] ?? []).includes(h.email)}
                    onChange={(e) => setHelped((m) => ({ ...m, [n.id]: e.target.checked ? [...(m[n.id] ?? []), h.email] : (m[n.id] ?? []).filter((x) => x !== h.email) }))} />
                  {h.name} ({h.email})
                </label>
              ))}
            </fieldset>
          )}
          {!n.closed && <button type="button" className="text-sm underline text-red-700" onClick={() => void close(n.id)}>Close</button>}
        </div>
      ))}
    </section>
  );
}

type AdminProject = { id: string; name: string; status: string; leads: string[]; roles: { id: string; title: string; closed?: boolean; offers: { email: string; name: string }[] }[] };
const emailList = (s: string) => s.split(",").map((e) => e.trim()).filter(Boolean);

/** Hackathon projects: create one, set its co-leads, delete it, and see offers (api/_projects.ts). */
function ProjectsAdmin({ secret }: { secret: string }) {
  const [items, setItems] = useState<AdminProject[]>([]);
  const [draft, setDraft] = useState({ name: "", leads: "" });
  const [leads, setLeads] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    fetch(`${API}?action=projects-admin`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: AdminProject[] }>) : null))
      .then((d) => { if (d) { setItems(d.items); setLeads(Object.fromEntries(d.items.map((p) => [p.id, p.leads.join(", ")]))); } }, () => {});
  }, [secret, version]);

  async function call(action: string, payload: unknown): Promise<boolean> {
    setError("");
    const res = await fetch(`${API}?action=${action}`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(payload) });
    if (!res.ok) setError(String(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't save."));
    setVersion((v) => v + 1);
    return res.ok;
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (await call("project-create", { name: draft.name, leads: emailList(draft.leads) })) setDraft({ name: "", leads: "" });
  }

  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Projects</h2>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <form onSubmit={(e) => void create(e)} className="space-y-2 rounded-card border border-line bg-panel p-4">
        <label htmlFor="project-name" className="block text-sm font-semibold text-fg">Project name</label>
        <input id="project-name" required maxLength={60} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} />
        <label htmlFor="project-leads" className="block text-sm font-semibold text-fg">Lead emails, up to 3, separated by commas (each gets an email)</label>
        <input id="project-leads" value={draft.leads} onChange={(e) => setDraft({ ...draft, leads: e.target.value })} className={field} />
        <button type="submit" className={button}>Create project</button>
      </form>
      {items.length === 0 && <p className="text-[15px] text-muted">No projects yet.</p>}
      {items.map((p) => (
        <div key={p.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
          <p className="font-semibold text-fg">{p.name} <span className="text-sm font-normal text-fg-faint">({p.status})</span></p>
          <label htmlFor={`leads-${p.id}`} className="block text-sm font-semibold text-fg">Leads</label>
          <div className="flex gap-2">
            <input id={`leads-${p.id}`} value={leads[p.id] ?? ""} onChange={(e) => setLeads({ ...leads, [p.id]: e.target.value })} className={field} />
            <button type="button" className={button} onClick={() => void call("project-leads", { id: p.id, leads: emailList(leads[p.id] ?? "") })}>Save</button>
          </div>
          {p.roles.filter((r) => !r.closed).map((r) => (
            <p key={r.id} className="text-sm text-fg-soft">
              {r.title}: {r.offers.length === 0 ? "no offers yet" : `${r.offers.length} offered: ${r.offers.map((o) => `${o.name} (${o.email})`).join(", ")}`}
            </p>
          ))}
          {deleting === p.id ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-fg">Delete {p.name}? Its roles and offers go too.</span>
              <button type="button" className="underline text-red-700" onClick={() => { setDeleting(null); void call("project-delete", { id: p.id }); }}>Delete</button>
              <button type="button" className="underline text-fg-soft" onClick={() => setDeleting(null)}>Keep it</button>
            </div>
          ) : (
            <button type="button" className="text-sm underline text-red-700" onClick={() => setDeleting(p.id)}>Delete</button>
          )}
        </div>
      ))}
    </section>
  );
}

type Announcement = { id: string; title: string; body: string; at: number };

/** Announcements on every member's workspace home (api/_workspace.ts). */
function Announcements({ secret }: { secret: string }) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  const call = (action: string, payload: unknown) =>
    fetch(`${API}?action=${action}`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

  useEffect(() => {
    fetch(`${API}?action=announcements`, { headers: { authorization: `Bearer ${secret}` } })
      .then((res) => (res.ok ? (res.json() as Promise<{ items: Announcement[] }>) : null))
      .then((d) => d && setItems(d.items), () => {});
  }, [secret]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    const res = await call(editing ? "announce-edit" : "announce", { id: editing, title, body });
    if (!res.ok) return setError(String(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't save."));
    setEditing(null);
    setTitle("");
    setBody("");
    const saved = (await res.json()) as Announcement;
    setItems((list) => [saved, ...list.filter((a) => a.id !== saved.id)]);
  }

  async function remove(id: string) {
    const res = await call("announce-delete", { id });
    if (res.ok) setItems((list) => list.filter((a) => a.id !== id));
  }

  return (
    <section className="space-y-4 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Announcements</h2>
      <form onSubmit={save} className="space-y-3 rounded-card border border-line bg-panel p-5">
        <label htmlFor="ann-title" className="block text-sm font-semibold text-fg">{editing ? "Edit announcement" : "New announcement"}</label>
        <input id="ann-title" required maxLength={120} placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
        <textarea aria-label="Announcement text" rows={4} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} className={field} />
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <div className="flex gap-3">
          <button type="submit" className={button}>{editing ? "Save changes" : "Post to all members"}</button>
          {editing && (
            <button type="button" className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-fg-soft" onClick={() => { setEditing(null); setTitle(""); setBody(""); }}>
              Cancel
            </button>
          )}
        </div>
      </form>
      {items.length === 0 ? (
        <p className="text-[15px] text-muted">No announcements yet.</p>
      ) : (
        items.map((a) => (
          <div key={a.id} className="space-y-2 rounded-card border border-line bg-panel p-5">
            <p className="font-semibold text-fg">{a.title}</p>
            <p className="whitespace-pre-line text-[15px] text-fg-soft">{a.body}</p>
            <div className="flex gap-3 text-sm">
              <button type="button" className="underline" onClick={() => { setEditing(a.id); setTitle(a.title); setBody(a.body); }}>Edit</button>
              <button type="button" className="underline text-red-700" onClick={() => void remove(a.id)}>Delete</button>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

type AdminListing = { email: string; name: string; code: string; title: string; detail: string; skills: string[]; availability: string; rate: string; verified: boolean };

/** Skills providers waiting to be verified, and those already verified (api/_skills.ts). */
function SkillsAdmin({ secret }: { secret: string }) {
  const [items, setItems] = useState<AdminListing[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    fetch(`${API}?action=skills-admin`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: AdminListing[] }>) : null))
      .then((d) => d && setItems(d.items), () => {});
  }, [secret, version]);

  async function setVerified(l: AdminListing, verified: boolean) {
    if (!verified && !window.confirm(`Un-verify ${l.name}? Their listing disappears for members.`)) return;
    await fetch(`${API}?action=skill-verify`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ code: l.code, verified }),
    });
    setVersion((v) => v + 1);
  }

  const waiting = items.filter((l) => !l.verified);
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Skills providers</h2>
      <p className="text-sm text-fg-soft">{waiting.length === 0 ? "None waiting." : `${waiting.length} waiting for verification.`}</p>
      {[...waiting, ...items.filter((l) => l.verified)].map((l) => (
        <div key={l.code} className="space-y-1 rounded-card border border-line bg-panel p-4">
          <p className="text-[15px] text-fg"><span className="font-semibold">{l.name}</span> ({l.email}) · {l.verified ? "Verified" : "Waiting"}</p>
          <p className="text-sm text-fg">{l.title}</p>
          {l.detail && <p className="whitespace-pre-line text-sm text-fg-soft">{l.detail}</p>}
          <p className="text-xs text-fg-faint">{[l.skills.join(", "), l.availability, l.rate].filter(Boolean).join(" · ")}</p>
          {l.verified ? (
            <button type="button" className="text-sm underline text-red-700" onClick={() => void setVerified(l, false)}>Un-verify</button>
          ) : (
            <button type="button" className={button} onClick={() => void setVerified(l, true)}>Verify</button>
          )}
        </div>
      ))}
    </section>
  );
}

type ItemReport = { id: string; kind: "prayer" | "resource"; reason: string; by: string; at: number; href: string; text: string };

/** Reports on prayer requests and resources (api/_moderation.ts); act on the item from its page, then dismiss. */
function ItemReports({ secret }: { secret: string }) {
  const [items, setItems] = useState<ItemReport[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    fetch(`${API}?action=item-reports`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: ItemReport[] }>) : null))
      .then((d) => d && setItems(d.items), () => {});
  }, [secret, version]);
  async function dismiss(id: string) {
    await fetch(`${API}?action=item-report-dismiss`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ id }) });
    setVersion((v) => v + 1);
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Reported prayers and resources</h2>
      {items.length === 0 && <p className="text-[15px] text-muted">No reports.</p>}
      {items.map((r) => (
        <div key={r.id} className="flex items-start gap-3 rounded-card border border-line bg-panel p-3">
          <p className="min-w-0 flex-1 text-[15px] text-fg">
            <span className="text-xs font-semibold uppercase text-fg-faint">{r.kind}</span> {r.text}
            <br />
            <span className="text-sm text-fg-soft">Reported by {r.by}{r.reason && `: ${r.reason}`}</span>
          </p>
          <a href={r.href} className="text-sm underline text-fg-soft">Open</a>
          <button type="button" className="text-sm underline text-fg-soft" onClick={() => void dismiss(r.id)}>Dismiss</button>
        </div>
      ))}
    </section>
  );
}

/** The last 200 owner actions, newest first (written by audit() in api/_community.ts). */
function AuditLog({ secret }: { secret: string }) {
  const [items, setItems] = useState<{ at: number; what: string }[]>([]);
  useEffect(() => {
    fetch(`${API}?action=audit`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: { at: number; what: string }[] }>) : null))
      .then((d) => d && setItems(d.items), () => {});
  }, [secret]);
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Audit log ({items.length})</summary>
        <ul className="mt-3 space-y-1">
          {items.map((a, i) => <li key={i} className="text-sm text-fg"><span className="text-fg-faint">{new Date(a.at).toLocaleString()}</span> {a.what}</li>)}
        </ul>
      </details>
    </section>
  );
}

type Week = { from: number; members: number; posts: number; rsvps: number; prayers: number };
const SERIES = [
  { key: "members", label: "New members", color: "bg-accent" },
  { key: "posts", label: "Posts", color: "bg-sky-500" },
  { key: "rsvps", label: "RSVPs", color: "bg-amber-500" },
  { key: "prayers", label: "Prayers", color: "bg-emerald-500" },
] as const;

/** Weekly counts over the last 12 weeks (api/_admin.ts), one small bar chart per series. */
function ActivityChart({ secret }: { secret: string }) {
  const [weeks, setWeeks] = useState<Week[]>([]);
  useEffect(() => {
    fetch(`${API}?action=activity`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ weeks: Week[] }>) : null))
      .then((d) => d && setWeeks(d.weeks), () => {});
  }, [secret]);
  if (!weeks.length) return null;
  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <section className="space-y-3">
      <h2 className="font-display text-xl font-semibold text-fg">Activity, last 12 weeks</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {SERIES.map((s) => {
          const max = Math.max(1, ...weeks.map((w) => w[s.key]));
          const total = weeks.reduce((n, w) => n + w[s.key], 0);
          return (
            <figure key={s.key} className="rounded-card border border-line bg-panel p-3">
              <figcaption className="flex justify-between text-sm"><span className="font-semibold text-fg">{s.label}</span><span className="text-fg-faint">{total} total</span></figcaption>
              <div className="mt-2 flex h-20 items-end gap-1" role="img" aria-label={`${s.label} per week: ${weeks.map((w) => w[s.key]).join(", ")}`}>
                {weeks.map((w) => (
                  <div key={w.from} className={`flex-1 rounded-t ${s.color}`} style={{ height: `${Math.max(4, (w[s.key] / max) * 100)}%`, opacity: w[s.key] ? 1 : 0.2 }}
                    title={`Week of ${day(w.from)}: ${w[s.key]}`} />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-xs text-fg-faint"><span>{day(weeks[0].from)}</span><span>this week</span></div>
            </figure>
          );
        })}
      </div>
      <p className="text-xs text-fg-faint">RSVPs count in the week of the event.</p>
    </section>
  );
}

type AdminMember = { email: string; name: string; code: string; joined: number; seen: number | null; suspended: boolean };

/** Everyone who joined, with join date and last seen; suspend stops posting but not reading. */
function MembersAdmin({ secret }: { secret: string }) {
  const [items, setItems] = useState<AdminMember[]>([]);
  const [q, setQ] = useState("");
  const load = useCallback(() => {
    fetch(`${API}?action=members-admin`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: AdminMember[] }>) : null))
      .then((d) => d && setItems(d.items), () => {});
  }, [secret]);
  useEffect(load, [load]);
  async function toggle(m: AdminMember) {
    if (!m.suspended && !window.confirm(`Suspend ${m.name}? They can still read, but can't post until you unsuspend them.`)) return;
    await fetch(`${API}?action=member-suspend`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ email: m.email, on: !m.suspended }) });
    load();
  }
  const term = q.trim().toLowerCase();
  const shown = term ? items.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(term)) : items;
  const date = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString() : "never");
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Members ({items.length})</summary>
        <input type="search" aria-label="Filter members" placeholder="Filter by name or email" value={q} onChange={(e) => setQ(e.target.value)}
          className="mt-3 w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-fg" />
        <ul className="mt-3 divide-y divide-line">
          {shown.map((m) => (
            <li key={m.email} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="font-semibold text-fg">{m.name}</span> <span className="text-fg-faint">{m.email}</span>
                {m.suspended && <span className="ml-2 rounded-full border border-red-600 px-2 text-xs font-semibold text-red-600">Suspended</span>}</span>
              <span className="text-fg-faint">Joined {date(m.joined)} · Seen {date(m.seen)}</span>
              <button type="button" onClick={() => void toggle(m)} className="font-semibold text-accent hover:underline">{m.suspended ? "Unsuspend" : "Suspend"}</button>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/** Sends the weekly digest to members who opted in (api/_digest.ts). Real email: asks first. */
function DigestSend({ secret }: { secret: string }) {
  const [status, setStatus] = useState("");
  async function send() {
    if (!window.confirm("Email the weekly digest now to every member who turned it on?")) return;
    setStatus("Sending…");
    const res = await fetch(`${API}?action=digest-send`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: "{}" });
    setStatus(res.ok ? `Sent to ${((await res.json()) as { sent: number }).sent} member(s).` : "Couldn't send it. Try again.");
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Weekly digest</h2>
      <p className="text-[15px] text-muted">Events in the next 7 days, resources from the last 7, and a count of new prayer requests. Only members who opted in get it.</p>
      <button type="button" className={button} onClick={() => void send()}>Send this week's digest</button>
      {status && <p className="text-sm text-fg-soft" role="status">{status}</p>}
    </section>
  );
}

type DmReport = { id: string; by: string; against: string; reason: string; messages: { from: string; text: string; at: number }[]; at: number };

/** Reported direct messages, with the last few messages for context (api/_people.ts). */
function DmReports({ secret }: { secret: string }) {
  const [items, setItems] = useState<DmReport[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    fetch(`${API}?action=dm-reports`, { headers: { authorization: `Bearer ${secret}` } })
      .then((r) => (r.ok ? (r.json() as Promise<{ items: DmReport[] }>) : null))
      .then((d) => d && setItems(d.items), () => {});
  }, [secret, version]);
  async function dismiss(id: string) {
    await fetch(`${API}?action=dm-report-dismiss`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ id }) });
    setVersion((v) => v + 1);
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="font-display text-xl font-semibold text-fg">Reported messages</h2>
      {items.length === 0 && <p className="text-[15px] text-muted">No reports.</p>}
      {items.map((r) => (
        <div key={r.id} className="space-y-2 rounded-card border border-line bg-panel p-3 text-sm">
          <p className="text-fg"><strong>{r.by}</strong> reported <strong>{r.against}</strong>{r.reason && `: ${r.reason}`}</p>
          <ul className="space-y-1 text-fg-soft">{r.messages.map((m, i) => <li key={i}><span className="font-semibold">{m.from}:</span> {m.text}</li>)}</ul>
          <button type="button" className="underline text-fg-soft" onClick={() => void dismiss(r.id)}>Dismiss</button>
        </div>
      ))}
    </section>
  );
}
