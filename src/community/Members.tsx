import { useEffect, useMemo, useState } from "react";
import { get, post, type Profile } from "./api";
import Avatar from "./Avatar";
import { go } from "./router";

type Listing = { code: string; title: string; verified: boolean; availability: string; rate: string; thanks: { id: string; by: string; text: string }[] };

/** Verified Skills providers by member code; members without a listing are simply absent. */
function useProviders() {
  const [byCode, setByCode] = useState(new Map<string, Listing>());
  useEffect(() => {
    get<{ items: Listing[]; mine: Listing | null }>("skills").then((d) => {
      const all = [...d.items, ...(d.mine?.verified ? [d.mine] : [])];
      setByCode(new Map(all.map((l) => [l.code, l])));
    }, () => {});
  }, []);
  return byCode;
}
const link = (path: string) => ({ href: path, onClick: (e: React.MouseEvent) => { e.preventDefault(); go(path); } });

/** Everyone who set up a profile, searchable by skill (the `members` read in api/_workspace.ts). */
export default function Members() {
  const [items, setItems] = useState<Profile[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const providers = useProviders();

  useEffect(() => {
    get<{ items: Profile[] }>("members").then(
      (d) => setItems(d.items),
      (e) => { setItems([]); setError(e instanceof Error ? e.message : "Something went wrong. Try again."); },
    );
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items ?? [];
    return (items ?? []).filter((m) => [m.name, m.headline, m.bio, ...m.tags].join(" ").toLowerCase().includes(needle));
  }, [items, q]);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Members</h1>
      <p className="text-[15px] text-muted">Find people by name or skill. Add a headline or skills to <a href="/workspace/profile" className="underline">your profile</a> to appear here.</p>
      <label className="sr-only" htmlFor="members-q">Search members</label>
      <input id="members-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or skill"
        className="w-full max-w-sm rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg" />
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-[15px] text-muted">{items.length === 0 ? "No one has set up a profile yet." : "No one matches that search."}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {shown.map((m) => (
            <li key={m.code} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <div className="flex items-center gap-3">
                <Avatar code={m.code} version={m.avatar} name={m.name} size={44} />
                <div className="min-w-0">
                  <h2 className="truncate font-semibold text-fg">
                    <a {...link(`/workspace/members/${m.code}`)} className="hover:underline">{m.name}</a>
                    {providers.has(m.code) && <a {...link("/workspace/skills")} className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">Offers skills</a>}
                    {m.mentor && <span className="ml-2 rounded-full border border-accent/40 px-2 py-0.5 text-xs text-accent">Open to mentor</span>}
                  </h2>
                  {m.headline && <p className="truncate text-sm text-fg-soft">{m.headline}</p>}
                </div>
              </div>
              {m.bio && <p className="line-clamp-3 text-sm text-fg">{m.bio}</p>}
              {m.tags.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Skills">
                  {m.tags.map((s, i) => (
                    <li key={`${s}-${i}`}>
                      <button type="button" onClick={() => setQ(s)} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-fg-soft hover:text-fg">{s}</button>
                    </li>
                  ))}
                </ul>
              )}
              {m.website && <a href={m.website} target="_blank" rel="noopener noreferrer nofollow" className="block truncate text-sm text-accent hover:underline">{m.website.replace(/^https:\/\//, "")}</a>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One member's page: their profile and, when verified, their Skills listing. */
export function MemberPage({ code }: { code: string }) {
  const [m, setM] = useState<Profile | null | undefined>(undefined);
  const providers = useProviders();
  useEffect(() => {
    get<{ items: Profile[] }>("members").then((d) => setM(d.items.find((x) => x.code === code) ?? null), () => setM(null));
  }, [code]);
  const listing = providers.get(code);
  const [badges, setBadges] = useState<{ slug: string; title: string; kind: "course" | "path" }[]>([]);
  useEffect(() => { get<{ items: typeof badges }>("member-badges", { code }).then((d) => setBadges(d.items), () => setBadges([])); }, [code]);

  if (m === undefined) return <p className="text-sm text-fg-faint" role="status">Loading…</p>;
  if (m === null) return <p className="text-[15px] text-muted">That member hasn't set up a profile. <a {...link("/workspace/members")} className="underline">Back to Members</a></p>;
  return (
    <div className="space-y-4">
      <a {...link("/workspace/members")} className="text-sm text-fg-faint hover:text-fg">← Members</a>
      <div className="flex items-center gap-4">
        <Avatar code={m.code} version={m.avatar} name={m.name} size={72} />
        <div>
          <h1 className="font-display text-3xl font-semibold text-fg">{m.name}</h1>
          {m.headline && <p className="text-[15px] text-fg-soft">{m.headline}</p>}
          <p className="text-xs text-fg-faint">Joined {new Date(m.joined).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <a {...link(`/workspace/messages/${m.code}`)} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110">Message</a>
        {m.mentor && <span className="self-center rounded-full border border-accent/40 px-2.5 py-0.5 text-xs font-semibold text-accent">Open to mentor</span>}
      </div>
      {m.bio && <p className="whitespace-pre-line text-[15px] text-fg">{m.bio}</p>}
      {badges.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Finished courses">
          {badges.map((x) => (
            <li key={x.kind + x.slug}><a href={x.kind === "path" ? `/paths/${x.slug}` : `/courses/${x.slug}`} className="rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-semibold text-accent hover:underline">
              {x.kind === "path" ? "Path" : "Course"} finished: {x.title}
            </a></li>
          ))}
        </ul>
      )}
      {m.mentor && <MentorAsk code={m.code} name={m.name} />}
      {m.tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Skills">
          {m.tags.map((s, i) => <li key={`${s}-${i}`} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-fg-soft">{s}</li>)}
        </ul>
      )}
      {m.website && <a href={m.website} target="_blank" rel="noopener noreferrer nofollow" className="block text-sm text-accent hover:underline">{m.website.replace(/^https:\/\//, "")}</a>}
      {listing && (
        <section aria-label="Skills listing" className="space-y-2 rounded-card border border-line bg-panel p-4">
          <p className="text-sm font-semibold text-accent">Verified on Skills</p>
          <p className="font-semibold text-fg">{listing.title}</p>
          <p className="text-sm text-fg-soft">{[listing.availability && `Available: ${listing.availability}`, listing.rate && `Rate: ${listing.rate}`].filter(Boolean).join(" · ")}</p>
          {listing.thanks.slice(0, 3).map((x) => <p key={x.id} className="text-sm text-fg-soft">"{x.text}" <span className="text-fg-faint">— {x.by}</span></p>)}
          <a {...link("/workspace/skills")} className="inline-block text-sm font-semibold text-accent hover:underline">Ask for help on Skills</a>
        </section>
      )}
    </div>
  );
}

/** Ask a member who is open to mentoring; the request goes to them by email (api/_people.ts). */
function MentorAsk({ code, name }: { code: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="text-sm font-semibold text-accent hover:underline">Ask {name.split(/\s+/)[0]} to mentor you</button>;
  return (
    <form className="space-y-2 rounded-card border border-line bg-panel p-4" onSubmit={(e) => {
      e.preventDefault();
      setStatus("");
      post("mentor-ask", { code, message }).then(() => { setStatus("Sent. They'll reply by email or message."); setMessage(""); }, (err) => setStatus(err instanceof Error ? err.message : "That didn't send."));
    }}>
      <label htmlFor="mentor-msg" className="block text-sm font-semibold text-fg">What would you like help with?</label>
      <textarea id="mentor-msg" required maxLength={1000} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg" />
      <div className="flex items-center gap-3">
        <button type="submit" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent">Send request</button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-fg-faint">Cancel</button>
        {status && <span className="text-sm text-fg-soft" role="status">{status}</span>}
      </div>
    </form>
  );
}
