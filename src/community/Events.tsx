import { useEffect, useState } from "react";
import { get, post } from "./api";
import { downloadIcs } from "./ics";
import { SaveButton } from "./Find";
import { fitToWebp } from "./imageResize";

type Event = {
  id: string; title: string; at: number; place: string; link: string; detail: string; going: string[]; mine: boolean;
  capacity: number; waiting: number; mineWaiting: boolean;
};
type Past = {
  id: string; title: string; at: number; place: string; going: number; came?: number;
  photos?: { id: string; by: string; mine: boolean }[]; canAddPhoto?: boolean; people?: { code: string; name: string; came: boolean }[];
};

const field = "w-full rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg";
const errorOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Upcoming meetups and demo days; members say they're going (api/_events.ts). */
export default function Events() {
  const [items, setItems] = useState<Event[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState("");
  const [past, setPast] = useState<Past[]>([]);

  const load = () =>
    get<{ items: Event[]; past?: Past[]; canManage: boolean }>("events").then(
      (d) => { setItems(d.items); setPast(d.past ?? []); setCanManage(d.canManage); },
      (e) => { setItems([]); setError(errorOf(e)); },
    );
  useEffect(() => { void load(); }, []);

  async function act(fn: () => Promise<unknown>) {
    setError("");
    try { await fn(); } catch (e) { setError(errorOf(e)); }
  }
  // Reload after an RSVP so the names list shows the member's own name correctly.
  const going = (e: Event) => act(async () => { await post("event-going", { id: e.id }); await load(); });
  const remove = (e: Event) => {
    if (window.confirm(`Delete "${e.title}"? Everyone's RSVP goes with it.`)) void act(async () => { await post("event-delete", { id: e.id }); await load(); });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-fg">Events</h1>
          <p className="text-[15px] text-muted">Meetups, demo days and workshops. Let everyone know you're coming.</p>
        </div>
        {canManage && (
          <button type="button" onClick={() => setAdding((v) => !v)} aria-expanded={adding} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110">
            {adding ? "Close" : "Post an event"}
          </button>
        )}
      </div>

      {adding && <EventForm onDone={() => { setAdding(false); void load(); }} />}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      {items === null ? (
        <p className="text-sm text-fg-faint" role="status">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-muted">Nothing on the calendar yet. New events are announced on the home page.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((e) => editing === e.id ? (
            <li key={e.id}><EventForm event={e} onDone={() => { setEditing(""); void load(); }} /></li>
          ) : (
            <li key={e.id} className="space-y-2 rounded-card border border-line bg-panel p-4">
              <p className="text-sm font-semibold text-accent">{when(e.at)}</p>
              <h2 className="font-display text-xl font-semibold text-fg">{e.title}</h2>
              {e.place && <p className="text-sm text-fg-soft">{e.place}</p>}
              {e.detail && <p className="whitespace-pre-line text-[15px] text-fg">{e.detail}</p>}
              {e.link && <a href={e.link} target="_blank" rel="noopener noreferrer nofollow" className="inline-block text-sm font-semibold text-accent hover:underline">Join link</a>}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button type="button" aria-pressed={e.mine || e.mineWaiting} onClick={() => void going(e)}
                  className={e.mine || e.mineWaiting ? "rounded-full border border-accent px-4 py-2 text-sm font-semibold text-accent" : "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110"}>
                  {e.mine ? "You're going. Can't make it?" : e.mineWaiting ? "On the waitlist. Leave it?" : e.capacity && e.going.length >= e.capacity ? "Join the waitlist" : "I'm going"}
                </button>
                <span className="text-sm text-fg-faint">
                  {e.going.length === 0 ? "No one yet" : `${e.going.length} going: ${e.going.join(", ")}`}
                  {e.capacity > 0 && ` · ${e.capacity} seats`}
                  {e.waiting > 0 && ` · ${e.waiting} waiting`}
                </span>
                <button type="button" onClick={() => downloadIcs(e)} className="text-sm font-semibold text-accent hover:underline">Add to calendar</button>
                <SaveButton kind="event" id={e.id} title={e.title} href="/workspace/events" />
                {canManage && <button type="button" onClick={() => setEditing(e.id)} className="text-sm text-fg-faint hover:text-fg">Edit</button>}
                {canManage && <button type="button" onClick={() => remove(e)} className="text-sm text-fg-faint hover:text-red-600">Delete</button>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {past.length > 0 && (
        <details className="rounded-card border border-line bg-panel p-4">
          <summary className="cursor-pointer text-sm font-semibold text-fg-soft">Past events ({past.length})</summary>
          <ul className="mt-3 space-y-2">
            {past.map((p) => (
              <li key={p.id} className="space-y-2 text-sm">
                <p>
                  <span className="font-semibold text-fg">{p.title}</span>
                  <span className="text-fg-faint"> · {when(p.at)}{p.place ? ` · ${p.place}` : ""} · {p.came ? `${p.came} came` : `${p.going} said they'd go`}</span>
                </p>
                <PastExtras p={p} canManage={canManage} onChange={() => void load()} onError={setError} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// datetime-local wants the browser's local time with no zone: shift by the offset, then trim the ISO string.
const localInput = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** Posts a new event, or edits one when given it. */
function EventForm({ event, onDone }: { event?: Event; onDone: () => void }) {
  const [form, setForm] = useState(event
    ? { title: event.title, when: localInput(event.at), place: event.place, link: event.link, detail: event.detail, capacity: event.capacity ? String(event.capacity) : "", repeat: "1" }
    : { title: "", when: "", place: "", link: "", detail: "", capacity: "", repeat: "1" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      // datetime-local is the browser's local time; Date turns it into an exact moment.
      const body = { title: form.title, at: new Date(form.when).getTime(), place: form.place, link: form.link, detail: form.detail, capacity: form.capacity ? Number(form.capacity) : 0 };
      await (event ? post("event-edit", { id: event.id, ...body }) : post("event-add", { ...body, repeat: Number(form.repeat) }));
      onDone();
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-card border border-line bg-panel p-4">
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Title</span>
        <input required maxLength={120} value={form.title} onChange={set("title")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Date and time</span>
        <input required type="datetime-local" value={form.when} onChange={set("when")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Place (optional)</span>
        <input maxLength={200} placeholder="An address, or Online" value={form.place} onChange={set("place")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Join link (optional)</span>
        <input type="url" maxLength={500} placeholder="https://" value={form.link} onChange={set("link")} className={field} /></label>
      <label className="block space-y-1 text-sm font-semibold text-fg"><span>Details (optional)</span>
        <textarea maxLength={2000} rows={3} value={form.detail} onChange={set("detail")} className={field} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm font-semibold text-fg"><span>Seats (optional)</span>
          <input type="number" min={1} max={10000} placeholder="No limit" value={form.capacity} onChange={set("capacity")} className={field} /></label>
        {!event && (
          <label className="block space-y-1 text-sm font-semibold text-fg"><span>Repeat weekly</span>
            <select value={form.repeat} onChange={set("repeat")} className={field}>
              {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i === 0 ? "Just once" : `${i + 1} weeks in a row`}</option>)}
            </select></label>
        )}
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60">
        {busy ? "Saving…" : event ? "Save changes" : "Post event"}
      </button>
      {event && <button type="button" onClick={onDone} className="ml-3 text-sm text-fg-faint hover:text-fg">Cancel</button>}
    </form>
  );
}

/** A past event's photos, the photo upload for those who went, and the owner's check-in list. */
function PastExtras({ p, canManage, onChange, onError }: { p: Past; canManage: boolean; onChange: () => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try { await fn(); onChange(); } catch (e) { onError(errorOf(e)); }
    setBusy(false);
  }
  const photos = p.photos ?? [];
  return (
    <div className="space-y-2 pl-3">
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={`Photos from ${p.title}`}>
          {photos.map((ph) => (
            <li key={ph.id} className="relative">
              <a href={`/api/community?action=event-photo&p=${ph.id}`} target="_blank" rel="noopener">
                <img src={`/api/community?action=event-photo&p=${ph.id}`} alt={`Photo by ${ph.by}`} className="h-20 w-20 rounded-lg object-cover" loading="lazy" />
              </a>
              {(ph.mine || canManage) && (
                <button type="button" disabled={busy} onClick={() => { if (window.confirm("Delete this photo?")) void run(() => post("event-photo-delete", { id: p.id, photo: ph.id })); }}
                  className="absolute right-1 top-1 rounded-full bg-canvas/90 px-1.5 text-xs text-fg" aria-label="Delete photo">×</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.canAddPhoto && photos.length < 12 && (
        <label className="inline-block cursor-pointer text-sm font-semibold text-accent hover:underline">
          {busy ? "Adding…" : "Add a photo"}
          <input type="file" accept="image/*" className="sr-only" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void run(async () => post("event-photo-add", { id: p.id, image: await fitToWebp(f, 1000) })); }} />
        </label>
      )}
      {canManage && p.people && p.people.length > 0 && (
        <details>
          <summary className="cursor-pointer text-fg-soft">Check in ({p.people.filter((x) => x.came).length}/{p.people.length})</summary>
          <ul className="mt-1 space-y-1">
            {p.people.map((x) => (
              <li key={x.code}>
                <label className="flex items-center gap-2 text-fg">
                  <input type="checkbox" checked={x.came} disabled={busy} onChange={() => void run(() => post("event-checkin", { id: p.id, code: x.code }))} />
                  {x.name}
                </label>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
