import { useEffect, useState, type MouseEvent } from "react";
import { Megaphone } from "lucide-react";
import { get, post, type Announcement, type Me } from "./api";
import { NAV } from "./nav";
import { go } from "./router";
import { MyCoursesCard } from "./Courses";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

type SoonEvent = { id: string; title: string; at: number; place: string; going: string[]; mine?: boolean; mineWaiting?: boolean };
type MyPrayer = { mine: boolean; answered: boolean };
type NewResource = { id: string; title: string; url: string; by: string; at: number };

const link = (path: string) => ({ href: path, onClick: (e: MouseEvent) => { e.preventDefault(); go(path); } });

/** Community numbers, what's yours, and what's coming up; each read can fail on its own and its part just hides. */
function ComingUp() {
  const [all, setAll] = useState<SoonEvent[]>([]);
  const [allResources, setAllResources] = useState<NewResource[]>([]);
  const [prayers, setPrayers] = useState<MyPrayer[]>([]);
  const [members, setMembers] = useState<number | null>(null);
  useEffect(() => {
    get<{ items: SoonEvent[] }>("events").then((d) => setAll(d.items), () => {});
    get<{ items: NewResource[] }>("resources").then((d) => setAllResources(d.items), () => {});
    get<{ items: MyPrayer[] }>("prayers").then((d) => setPrayers(d.items), () => {});
    get<{ items: unknown[] }>("members").then((d) => setMembers(d.items.length), () => {});
  }, []);
  const events = all.slice(0, 2);
  const resources = [...allResources].sort((a, b) => b.at - a.at).slice(0, 3);
  const myEvents = all.filter((e) => e.mine || e.mineWaiting);
  const praying = prayers.filter((p) => p.mine && !p.answered).length;
  const stats = [
    members !== null && `${members} member${members === 1 ? "" : "s"} with profiles`,
    all.length > 0 && `${all.length} upcoming event${all.length === 1 ? "" : "s"}`,
    allResources.length > 0 && `${allResources.length} shared resource${allResources.length === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <>
      {stats.length > 0 && <p className="text-sm font-semibold text-fg-soft" aria-label="Community at a glance">{stats.join(" · ")}</p>}
      {(myEvents.length > 0 || praying > 0) && (
        <section aria-labelledby="you-h" className="space-y-3 rounded-card border border-accent/40 bg-panel p-5 shadow-card">
          <h2 id="you-h" className="text-sm font-bold uppercase tracking-[0.16em] text-accent">For you</h2>
          <ul className="space-y-1 text-[15px] text-fg">
            {myEvents.map((e) => (
              <li key={e.id}><a {...link("/workspace/events")} className="hover:underline">{e.mineWaiting ? "On the waitlist for" : "You're going to"} <strong>{e.title}</strong></a>, {new Date(e.at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</li>
            ))}
            {praying > 0 && <li><a {...link("/workspace/prayer")} className="hover:underline">You're praying for {praying} open request{praying === 1 ? "" : "s"}</a></li>}
          </ul>
        </section>
      )}
      {(events.length > 0 || resources.length > 0) && <UpNext events={events} resources={resources} />}
      <BuddyCard />
      <MyCoursesCard />
      <DigestToggle />
    </>
  );
}

function UpNext({ events, resources }: { events: SoonEvent[]; resources: NewResource[] }) {
  return (
    <section aria-labelledby="up-h" className="space-y-4">
      <h2 id="up-h" className="text-sm font-bold uppercase tracking-[0.16em] text-fg-soft">Coming up</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {events.length > 0 && (
          <div className="space-y-3 rounded-card border border-line bg-panel p-5 shadow-card">
            <a {...link("/workspace/events")} className="text-sm font-semibold text-accent hover:underline">Events</a>
            <ul className="space-y-3">
              {events.map((e) => (
                <li key={e.id}>
                  <p className="text-xs font-semibold text-fg-faint">{new Date(e.at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>
                  <p className="font-semibold text-fg">{e.title}</p>
                  <p className="text-sm text-fg-soft">{[e.place, e.going.length ? `${e.going.length} going` : ""].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
        {resources.length > 0 && (
          <div className="space-y-3 rounded-card border border-line bg-panel p-5 shadow-card">
            <a {...link("/workspace/resources")} className="text-sm font-semibold text-accent hover:underline">New resources</a>
            <ul className="space-y-3">
              {resources.map((r) => (
                <li key={r.id}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-fg hover:underline">{r.title}</a>
                  <p className="text-sm text-fg-soft">Added by {r.by}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** The front page: today's date, a greeting, announcements, and the way in to every section. */
export default function Home({ me }: { me: Me }) {
  const [items, setItems] = useState<Announcement[] | null>(null);
  useEffect(() => {
    get<{ items: Announcement[] }>("announcements").then((d) => setItems(d.items), () => setItems([]));
  }, []);
  const [now] = useState(() => new Date());
  const first = me.name.split(/\s+/)[0];
  const fresh = (items ?? []).filter((a) => now.getTime() - a.at < 7 * 86400_000).length;

  return (
    <div className="space-y-10">
      <header>
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-fg-soft">
          {now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
        </p>
        <h1 className="mt-3 font-display text-5xl font-extrabold tracking-tight text-fg sm:text-7xl">{greeting(now.getHours())}, {first}.</h1>
        <p className="mt-4 text-xl text-fg-soft">
          {items === null ? " " : fresh ? `${fresh} new announcement${fresh === 1 ? "" : "s"} this week.` : "Nothing needs you today."}
        </p>
      </header>

      <section aria-labelledby="ann-h" className="space-y-4">
        <h2 id="ann-h" className="text-sm font-bold uppercase tracking-[0.16em] text-fg-soft">Announcements</h2>
        {items === null ? (
          <p className="text-sm text-fg-faint" role="status">Loading…</p>
        ) : items.length === 0 ? (
          <div className="flex items-center gap-4 rounded-card border border-line bg-panel p-6 shadow-card">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-accent/10 text-accent"><Megaphone size={20} aria-hidden /></span>
            <p className="text-[15px] text-fg-soft">Welcome to Light Dunes. News from the team will show up here.</p>
          </div>
        ) : (
          items.map((a) => (
            <article key={a.id} className="rounded-card border border-line bg-panel p-6 shadow-card">
              <p className="text-xs font-semibold text-fg-faint">{new Date(a.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
              <h3 className="mt-1 font-display text-xl font-semibold text-fg">{a.title}</h3>
              {a.body && <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-fg-soft">{a.body}</p>}
            </article>
          ))
        )}
      </section>

      <ComingUp />

      <section aria-labelledby="go-h" className="space-y-4">
        <h2 id="go-h" className="text-sm font-bold uppercase tracking-[0.16em] text-fg-soft">Go to</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {NAV.filter((g) => !g.solo).map((g) => (
            <a key={g.label} href={g.items[0].path} onClick={(e) => { e.preventDefault(); go(g.items[0].path); }} className="rounded-card border border-line bg-panel p-5 shadow-card transition hover:border-accent">
              <g.icon size={20} aria-hidden className="text-accent" />
              <span className="mt-3 block font-semibold text-fg">{g.label}</span>
              <span className="block text-sm text-fg-faint">{g.items.map((i) => i.label).join(" · ")}</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Opt in or out of the weekly digest email (api/_digest.ts); off until the member turns it on. */
function DigestToggle() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { get<{ on?: boolean }>("digest").then((d) => setOn(!!d.on), () => {}); }, []);
  if (on === null) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-fg-soft">
      <input type="checkbox" checked={on} onChange={(e) => { const next = e.target.checked; setOn(next); post<{ on: boolean }>("digest", { on: next }).then((d) => setOn(d.on), () => setOn(!next)); }} />
      Email me a weekly digest of events and new resources
    </label>
  );
}

/** A new member's welcome buddy, matched on first visits (api/_people.ts); shows nothing otherwise. */
function BuddyCard() {
  const [buddy, setBuddy] = useState<{ name: string; code: string } | null>(null);
  useEffect(() => { post<{ buddy: { name: string; code: string } | null }>("buddy-check", {}).then((d) => setBuddy(d.buddy ?? null), () => {}); }, []);
  if (!buddy) return null;
  return (
    <p className="rounded-card border border-line bg-panel p-4 text-[15px] text-fg">
      Your welcome buddy is <strong>{buddy.name}</strong>. <a {...link(`/workspace/messages/${buddy.code}`)} className="font-semibold text-accent hover:underline">Say hello</a>
    </p>
  );
}
