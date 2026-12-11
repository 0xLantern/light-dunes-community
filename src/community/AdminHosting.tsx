import { useCallback, useEffect, useState } from "react";
import { button, field, small, useOwner } from "./AdminCourses";
import qrcode from "qrcode-generator";
import { fitToWebp } from "./imageResize";

// Owner tools for batch 3 (api/_hosting.ts, api/_learning.ts, api/_sessions.ts): the waitlist, invoices, walk-ins and the
// printable sign-in sheet, course reviews, learning paths and public sessions.
// Batch 4 (docs/superpowers/specs/2026-12-06-workshops-4-design.md): invoice status, gallery, resource pack, the trainer
// calendar, the session waiting list and the quiz report.

export type HostPrep = { room: string; av: string; questions: string; at: number };
export type Invoice = { number: number; date: string; due: string; currency: string; items: { label: string; amount: number }[]; status?: "sent" | "paid"; sentAt?: number; paidAt?: number; paid?: number; payUrl?: string; depositUrl?: string };
export type Detail = {
  attendees: { name: string; email: string }[];
  feedback: { count: number; average: number | null; answers: { rating: number; useful: string; improve: string }[] };
  presurvey: { count: number; level: number | null; hopes: string[] };
  walkins: { name: string; email: string }[];
  photos?: string[];
  testimonialReady?: boolean;
  before?: number | null;
  after?: number | null;
  answers?: number;
  perDay?: number[];
  /** Batch 7: access needs (host first, then door sign-ins) and what survey answers said people have tried. */
  access?: { name: string; text: string }[];
  experiences?: string[];
};
type ReqLite = { id: string; org: string; name: string; email: string; booking?: { title: string; when: number; place: string }; hostPrep?: HostPrep; invoice?: Invoice; packSent?: number };
const photoUrl = (p: string) => `/api/community?action=workshop-photo&p=${p}`;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (n: number, cur: string) => `${cur} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Opens a print window with our own escaped HTML; the person prints or saves it as PDF. */
function printHtml(title: string, body: string) {
  const w = window.open("", "_blank", "width=800,height=900");
  if (!w) return;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:Arial,sans-serif;color:#222;margin:32px}h1{font-size:22px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}
th,td{border:1px solid #bbb;padding:8px;text-align:left;font-size:14px}td.n{text-align:right}.muted{color:#666;font-size:13px}.row{display:flex;justify-content:space-between;gap:24px;margin-top:16px}</style>
${body}<script>window.onload=()=>window.print()</script>`);
  w.document.close();
}

/** Host prep answers, the pre-survey, walk-ins and the printable sign-in sheet (inside a booked request). */
export function HostingTools({ r, secret, detail, reload }: { r: ReqLite; secret: string; detail: Detail | null; reload: () => void }) {
  const { send } = useOwner(secret);
  const [w, setW] = useState({ name: "", email: "" });
  const [msg, setMsg] = useState("");
  async function walkin() {
    setMsg("");
    const res = await send("workshop-walkin", { id: r.id, ...w });
    setMsg(res.ok ? (res.data?.member ? `${w.name} is a member, so they're signed in and will get a certificate.` : `${w.name} added as a walk-in.`) : res.error ?? "That didn't work.");
    if (res.ok) { setW({ name: "", email: "" }); reload(); }
  }
  function sheet() {
    if (!r.booking) return;
    const names = [...(detail?.attendees ?? []), ...(detail?.walkins ?? [])];
    const rows = [...names.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.email)}</td><td></td></tr>`), ...Array.from({ length: 12 }, () => "<tr><td>&nbsp;</td><td></td><td></td></tr>")].join("");
    printHtml(`Sign-in sheet: ${r.booking.title}`, `<h1>${esc(r.booking.title)}</h1>
<p class="muted">${esc(r.org)} · ${esc(new Date(r.booking.when).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" }))}${r.booking.place ? ` · ${esc(r.booking.place)}` : ""}</p>
<table><thead><tr><th style="width:35%">Name</th><th style="width:40%">Email (for your certificate)</th><th>Signature</th></tr></thead><tbody>${rows}</tbody></table>`);
  }
  const label = "block text-sm font-semibold text-fg";
  return (
    <div className="space-y-3">
      {r.hostPrep && (
        <div className="space-y-1">
          <p className="font-semibold text-fg">Host prep <span className="font-normal text-fg-faint">· {new Date(r.hostPrep.at).toLocaleDateString()}</span></p>
          {r.hostPrep.room && <p className="text-fg-soft">Room: {r.hostPrep.room}</p>}
          {r.hostPrep.av && <p className="text-fg-soft">Screen and Wi-Fi: {r.hostPrep.av}</p>}
          {r.hostPrep.questions && <p className="whitespace-pre-line text-fg-soft">Questions: {r.hostPrep.questions}</p>}
        </div>
      )}
      {detail && detail.presurvey.count > 0 && (
        <div className="space-y-1">
          <p className="font-semibold text-fg">Pre-survey: {detail.presurvey.count} answered · confidence {detail.presurvey.level}/5</p>
          {detail.presurvey.hopes.map((h, i) => <p key={i} className="text-fg-soft">“{h}”</p>)}
        </div>
      )}
      {detail && (detail.after ?? null) !== null && <p className="text-fg-soft">Confidence: {detail.before ?? "?"}/5 before, {detail.after}/5 after ({detail.answers} answered)</p>}
      {detail && (detail.perDay?.length ?? 0) > 1 && <p className="text-fg-soft">Signed in per day: {detail.perDay!.map((n, i) => `day ${i + 1}: ${n}`).join(" · ")}</p>}
      {detail && detail.walkins.length > 0 && <p className="text-fg-soft">Walk-ins: {detail.walkins.map((x) => x.name).join(", ")}</p>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void walkin(); }}>
        <label className={`${label} min-w-36 flex-1`}>Walk-in name<input required maxLength={80} value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} className={field} /></label>
        <label className={`${label} min-w-44 flex-1`}>Email (optional)<input type="email" value={w.email} onChange={(e) => setW({ ...w, email: e.target.value })} className={field} /></label>
        <button type="submit" className={small}>Add walk-in</button>
      </form>
      <button type="button" className={small} onClick={sheet}>Print sign-in sheet</button>
      {r.booking && <Gallery r={r} secret={secret} photos={detail?.photos ?? []} reload={reload} />}
      {r.booking && <ResourcePack r={r} secret={secret} detail={detail} />}
      {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
    </div>
  );
}

/** Photos from the day, shown to people who signed in at the door. */
function Gallery({ r, secret, photos, reload }: { r: ReqLite; secret: string; photos: string[]; reload: () => void }) {
  const { send } = useOwner(secret);
  const [msg, setMsg] = useState("");
  async function add(files: FileList | null) {
    setMsg("");
    for (const file of Array.from(files ?? [])) {
      const res = await send("workshop-gallery-add", { id: r.id, image: await fitToWebp(file, 1000) });
      if (!res.ok) { setMsg(res.error ?? "That photo didn't upload."); break; }
    }
    reload();
  }
  async function remove(photo: string) {
    if (!window.confirm("Remove this photo? Attendees won't see it any more.")) return;
    await send("workshop-gallery-remove", { id: r.id, photo });
    reload();
  }
  return (
    <div className="space-y-2">
      <p className="font-semibold text-fg">Photos ({photos.length}/30) <span className="font-normal text-fg-faint">· only people who signed in see them</span></p>
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((p) => (
            <li key={p} className="space-y-1">
              <img src={photoUrl(p)} alt="" className="aspect-[4/3] w-full rounded object-cover" />
              <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => void remove(p)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <label className="block text-sm text-fg-soft">Add photos<input type="file" accept="image/*" multiple onChange={(e) => void add(e.target.files)} className="mt-1 block text-sm" /></label>
      {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
    </div>
  );
}

/** One email after the workshop with the slides and handouts, to attendees and walk-ins with an email. */
function ResourcePack({ r, secret, detail }: { r: ReqLite; secret: string; detail: Detail | null }) {
  const { send } = useOwner(secret);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(r.packSent ?? 0);
  const [msg, setMsg] = useState("");
  const people = (detail?.attendees.length ?? 0) + (detail?.walkins.filter((w) => w.email).length ?? 0);
  async function go() {
    if (!window.confirm(`Email the resource pack to up to ${people} ${people === 1 ? "person" : "people"}? It goes out once.`)) return;
    const res = await send("workshop-pack", { id: r.id, note });
    if (!res.ok) { setMsg(res.error ?? "That didn't send."); return; }
    setSent(Date.now());
    setMsg(`Sent to ${Number(res.data?.sent) || 0}.`);
  }
  if (sent) return <p className="text-fg-soft">Resource pack sent {new Date(sent).toLocaleDateString()}.{msg && ` ${msg}`}</p>;
  return (
    <div className="space-y-2">
      <p className="font-semibold text-fg">Resource pack</p>
      <textarea rows={2} maxLength={2000} aria-label="A short note for the email (optional)" placeholder="Thanks for coming. Here are the slides and handouts…" value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      <button type="button" className={small} disabled={!people} onClick={() => void go()}>Email the slides and handouts</button>
      {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
    </div>
  );
}

/** One request's invoice: edit the lines, save (the number is kept), print. */
export function InvoiceTools({ r, secret, onChange }: { r: ReqLite; secret: string; onChange: () => void }) {
  const { send } = useOwner(secret);
  const [lines, setLines] = useState(r.invoice?.items.map((x) => ({ label: x.label, amount: String(x.amount) })) ?? [{ label: r.booking?.title ?? "Workshop", amount: "" }]);
  const [due, setDue] = useState(r.invoice?.due ?? "");
  const [payUrl, setPayUrl] = useState(r.invoice?.payUrl ?? "");
  const [depositUrl, setDepositUrl] = useState(r.invoice?.depositUrl ?? "");
  const [msg, setMsg] = useState("");
  async function save(print: boolean) {
    setMsg("");
    const res = await send("workshop-invoice", { id: r.id, due, payUrl, depositUrl, items: lines.map((l) => ({ label: l.label, amount: Number(l.amount) })) });
    if (!res.ok) { setMsg(res.error ?? "That didn't work."); return; }
    onChange();
    const d = res.data as { invoice: Invoice; sender: { name: string; country: string; email: string }; to: { org: string; name: string; email: string } };
    setMsg(`Invoice ${d.invoice.number} saved.`);
    if (!print) return;
    const inv = d.invoice;
    const total = inv.items.reduce((n, x) => n + x.amount, 0);
    printHtml(`Invoice ${inv.number}`, `<div class="row"><div><h1>Invoice ${inv.number}</h1><p class="muted">Date ${esc(inv.date)} · Due ${esc(inv.due)}</p></div>
<div><strong>${esc(d.sender.name)}</strong><br>${esc(d.sender.country)}<br>${esc(d.sender.email)}</div></div>
<div class="row"><div><span class="muted">Bill to</span><br><strong>${esc(d.to.org)}</strong><br>${esc(d.to.name)}<br>${esc(d.to.email)}</div></div>
<table><thead><tr><th>Item</th><th style="width:30%">Amount</th></tr></thead><tbody>
${inv.items.map((x) => `<tr><td>${esc(x.label)}</td><td class="n">${esc(money(x.amount, inv.currency))}</td></tr>`).join("")}
<tr><th>Total</th><th class="n" style="text-align:right">${esc(money(total, inv.currency))}</th></tr></tbody></table>`);
  }
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  async function status(s: "sent" | "paid") {
    const res = await send("invoice-status", { id: r.id, status: s });
    setMsg(res.ok ? (s === "paid" ? "Marked paid." : "Marked sent. If it isn't paid 3 days after the due date, the host gets one reminder.") : res.error ?? "That didn't work.");
    if (res.ok) onChange();
  }
  const st = r.invoice?.status;
  const sum = r.invoice?.items.reduce((n, x) => n + x.amount, 0) ?? 0;
  const [paid, setPaid] = useState(r.invoice?.paid ? String(r.invoice.paid) : "");
  async function email() {
    if (!window.confirm(`Email Invoice ${r.invoice?.number} to ${r.email}?`)) return;
    const res = await send("invoice-email", { id: r.id });
    setMsg(res.ok ? `Invoice emailed to ${r.email}.` : res.error ?? "That didn't send.");
    if (res.ok) onChange();
  }
  async function payment() {
    const res = await send("invoice-payment", { id: r.id, amount: Number(paid) });
    setMsg(res.ok ? (Number(paid) >= sum ? "Paid in full." : `Recorded. Balance ${money(sum - Number(paid), r.invoice!.currency)}.`) : res.error ?? "That didn't work.");
    if (res.ok) onChange();
  }
  return (
    <div className="space-y-2">
      <p className="font-semibold text-fg">Invoice{r.invoice && <span className="font-normal text-fg-faint"> · number {r.invoice.number}{st === "paid" ? ` · paid ${r.invoice.paidAt ? new Date(r.invoice.paidAt).toLocaleDateString() : ""}` : st === "sent" ? " · sent, not paid" : " · draft"}</span>}</p>
      {lines.map((l, i) => (
        <div key={i} className="flex flex-wrap gap-2">
          <input aria-label="Item" value={l.label} maxLength={120} onChange={(e) => set(i, { label: e.target.value })} className={`${field} min-w-40 flex-1`} />
          <input aria-label="Amount" type="number" min={0} step="0.01" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} className={`${field} w-32`} />
          {lines.length > 1 && <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={small} onClick={() => setLines([...lines, { label: "", amount: "" }])}>Add a line</button>
        <label className="text-sm text-fg-soft">Due <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="rounded-lg border border-line bg-canvas px-2 py-1" /></label>
        <label className="text-sm text-fg-soft">Payment link (optional) <input type="url" maxLength={500} placeholder="https://…" value={payUrl} onChange={(e) => setPayUrl(e.target.value)} className="w-56 rounded-lg border border-line bg-canvas px-2 py-1" /></label>
        <label className="text-sm text-fg-soft">Deposit link (optional) <input type="url" maxLength={500} placeholder="https://…" value={depositUrl} onChange={(e) => setDepositUrl(e.target.value)} className="w-56 rounded-lg border border-line bg-canvas px-2 py-1" /></label>
        <button type="button" className={small} onClick={() => void save(false)}>Save invoice</button>
        <button type="button" className={small} onClick={() => void save(true)}>Save and print</button>
        {r.invoice && !st && <button type="button" className={small} onClick={() => void status("sent")}>Mark sent</button>}
        {r.invoice && st !== "paid" && <button type="button" className={small} onClick={() => void status("paid")}>Mark paid</button>}
        {r.invoice && <button type="button" className={small} onClick={() => void email()}>Email to host</button>}
      </div>
      {r.invoice && st !== "paid" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="text-fg-soft">Received so far ({r.invoice.currency}) <input type="number" min={0} step="0.01" value={paid} onChange={(e) => setPaid(e.target.value)} className="w-28 rounded-lg border border-line bg-canvas px-2 py-1" /></label>
          <button type="button" className={small} onClick={() => void payment()}>Record payment</button>
          {!!r.invoice.paid && <span className="text-fg-faint">Balance {money(sum - r.invoice.paid, r.invoice.currency)}</span>}
        </div>
      )}
      {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
    </div>
  );
}

/** People waiting for new open dates. They get one email when dates are added. */
export function WaitlistAdmin({ secret }: { secret: string }) {
  const { read } = useOwner(secret);
  const [items, setItems] = useState<{ name: string; email: string; org: string; at: number }[]>([]);
  useEffect(() => { void read<{ items: typeof items }>("waitlist").then((d) => d && setItems(d.items)); }, [read]);
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Waitlist for new dates ({items.length})</summary>
        <p className="mt-2 text-sm text-fg-faint">When you add open dates, everyone here gets one email and the list clears.</p>
        <ul className="mt-2 space-y-1 text-sm">
          {items.map((w) => <li key={w.email} className="text-fg-soft">{w.name}{w.org && ` · ${w.org}`} · <a href={`mailto:${w.email}`} className="text-accent hover:underline">{w.email}</a> · {new Date(w.at).toLocaleDateString()}</li>)}
        </ul>
      </details>
    </section>
  );
}

/** The invoice sender block: name, UAE and email only (never a street address). */
export function InvoiceSettingsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [s, setS] = useState({ name: "", email: "", currency: "AED" });
  const [msg, setMsg] = useState("");
  useEffect(() => { void read<typeof s>("invoice-settings").then((d) => d && setS(d)); }, [read]);
  async function save() {
    const r = await send("invoice-settings", s);
    setMsg(r.ok ? "Saved." : r.error ?? "That didn't work.");
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Invoice sender</summary>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
          <label className="font-semibold text-fg">Name<input maxLength={100} value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} className={field} /></label>
          <label className="font-semibold text-fg">Email<input type="email" value={s.email} onChange={(e) => setS({ ...s, email: e.target.value })} className={field} /></label>
          <label className="font-semibold text-fg">Currency<input maxLength={3} value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })} className={field} /></label>
          <p className="text-fg-faint sm:col-span-3">Invoices show this name, "UAE" and this email. No street address.</p>
          <div><button type="button" className={button} onClick={() => void save()}>Save</button></div>
          {msg && <p role="status">{msg}</p>}
        </div>
      </details>
    </section>
  );
}

type Review = { id: string; slug: string; name: string; rating: number; text: string; at: number; approved: boolean };

/** Course reviews: approve before they show on the course page. */
export function ReviewsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [items, setItems] = useState<Review[]>([]);
  const load = useCallback(() => { void read<{ items: Review[] }>("course-reviews").then((d) => d && setItems(d.items)); }, [read]);
  useEffect(load, [load]);
  async function moderate(x: Review, approve: boolean) {
    if (!approve && !window.confirm(`Delete ${x.name}'s review? This can't be undone.`)) return;
    await send("course-review-moderate", { slug: x.slug, id: x.id, approve });
    load();
  }
  const waiting = items.filter((x) => !x.approved).length;
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details open={waiting > 0}>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Course reviews ({waiting} waiting)</summary>
        <ul className="mt-3 space-y-2">
          {items.map((x) => (
            <li key={x.id} className="space-y-1 rounded-card border border-line p-3 text-sm">
              <p className="text-fg">{x.rating}/5 {x.text && `· ${x.text}`}</p>
              <p className="text-fg-faint">{x.name} · {x.slug} · {new Date(x.at).toLocaleDateString()} {x.approved && "· shown publicly"}</p>
              <div className="flex gap-3">
                {!x.approved && <button type="button" className={small} onClick={() => void moderate(x, true)}>Approve</button>}
                <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => void moderate(x, false)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

type PathEdit = { slug: string; title: string; summary: string; courses: string };

/** Learning paths: a few courses in order. Course slugs, one per line. */
export function PathsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [paths, setPaths] = useState<PathEdit[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    void read<{ items: { slug: string; title: string; summary: string; courses: string[] }[] }>("paths").then((d) => d && setPaths(d.items.map((p) => ({ ...p, courses: p.courses.join("\n") }))));
  }, [read]);
  const set = (i: number, patch: Partial<PathEdit>) => setPaths(paths.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  async function save() {
    const r = await send("paths-save", { paths: paths.map((p) => ({ ...p, courses: p.courses.split(/\s+/).filter(Boolean) })) });
    setMsg(r.ok ? "Saved. Paths with no published courses stay hidden." : r.error ?? "That didn't work.");
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Learning paths ({paths.length})</summary>
        <div className="mt-3 space-y-4 text-sm">
          {paths.map((p, i) => (
            <div key={i} className="grid gap-2 rounded-card border border-line p-3 sm:grid-cols-2">
              <label className="font-semibold text-fg">Title<input maxLength={100} value={p.title} onChange={(e) => set(i, { title: e.target.value })} className={field} /></label>
              <label className="font-semibold text-fg">Address (/paths/…)<input maxLength={40} placeholder="office-basics" value={p.slug} onChange={(e) => set(i, { slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} className={field} /></label>
              <label className="font-semibold text-fg sm:col-span-2">Summary<textarea rows={2} maxLength={400} value={p.summary} onChange={(e) => set(i, { summary: e.target.value })} className={field} /></label>
              <label className="font-semibold text-fg sm:col-span-2">Course addresses, in order, one per line<textarea rows={3} value={p.courses} onChange={(e) => set(i, { courses: e.target.value })} className={field} /></label>
              <button type="button" className="justify-self-start text-sm text-red-600 hover:underline" onClick={() => setPaths(paths.filter((_, j) => j !== i))}>Remove path</button>
            </div>
          ))}
          <div className="flex gap-3">
            <button type="button" className={small} onClick={() => setPaths([...paths, { slug: "", title: "", summary: "", courses: "" }])}>Add a path</button>
            <button type="button" className={button} onClick={() => void save()}>Save paths</button>
          </div>
          {msg && <p role="status">{msg}</p>}
        </div>
      </details>
    </section>
  );
}

type Session = { id: string; title: string; when: number; place: string; link: string; seats: number; detail: string; published: boolean; taken: number; door?: string; recording?: string };
type Who = { name: string; email: string };
type SessionPeople = { items: Who[]; waiting: Who[]; present: string[]; feedback: { count: number; average: number | null; comments: string[] } };
const doorUrl = (s: Session) => `${window.location.origin}/workshops/calendar?door=${s.id}&k=${s.door}`;
const qrData = (url: string) => { const qr = qrcode(0, "M"); qr.addData(url); qr.make(); return qr.createDataURL(8, 4); };
const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const blankSession = { id: "", title: "", when: "", place: "", link: "", seats: "20", detail: "", published: false, repeat: "1" };

/** Public sessions on /workshops/calendar, with who has a seat. */
export function SessionsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [items, setItems] = useState<Session[]>([]);
  const [f, setF] = useState(blankSession);
  const [rsvps, setRsvps] = useState<Record<string, SessionPeople>>({});
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { void read<{ items: Session[] }>("psessions").then((d) => d && setItems(d.items)); }, [read]);
  useEffect(load, [load]);
  async function save() {
    const r = await send("psession-save", { ...f, when: new Date(f.when).getTime(), seats: Number(f.seats), repeat: f.id ? 1 : Number(f.repeat) });
    setMsg(r.ok ? (Number(r.data?.made) > 1 ? `Saved ${Number(r.data?.made)} sessions, one week apart.` : "Saved.") : r.error ?? "That didn't work.");
    if (r.ok) { setF(blankSession); load(); }
  }
  async function remove(s: Session) {
    if (!window.confirm(`Delete "${s.title}" and its ${s.taken} seat bookings? This can't be undone.`)) return;
    await send("psession-delete", { id: s.id });
    load();
  }
  const who = async (id: string) => {
    const d = await read<SessionPeople>(`psession-rsvps&id=${id}`);
    if (d) setRsvps({ ...rsvps, [id]: d });
  };
  async function certs(s: Session) {
    const n = rsvps[s.id]?.present.length ?? 0;
    if (!window.confirm(`Email a certificate to everyone who checked in${n ? ` (${n})` : ""}? People who already have one are skipped.`)) return;
    const r = await send("psession-certs", { id: s.id });
    setMsg(r.ok ? `${Number(r.data?.issued) || 0} certificates sent.` : r.error ?? "That didn't work.");
  }
  async function recording(s: Session) {
    const url = window.prompt(`Recording link for "${s.title}" (https://…). It's emailed once to everyone who checked in.`)?.trim();
    if (!url) return;
    if (!window.confirm(`Email ${url} to everyone who checked in at "${s.title}"? This can only be sent once.`)) return;
    const r = await send("psession-recording", { id: s.id, url });
    setMsg(r.ok ? `Recording sent to ${Number(r.data?.sent) || 0} people.` : r.error ?? "That didn't work.");
    if (r.ok) load();
  }
  const doorSheet = (s: Session) => printHtml(`Check in: ${s.title}`, `<div style="text-align:center"><h1>${esc(s.title)}</h1>
<p class="muted">${esc(new Date(s.when).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" }))}</p>
<p>Scan to check in with the email you booked with.</p><img src="${qrData(doorUrl(s))}" alt="" style="width:320px;height:320px;image-rendering:pixelated"><p class="muted">${esc(doorUrl(s))}</p></div>`);
  const label = "font-semibold text-fg";
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Open sessions ({items.length})</summary>
        <ul className="mt-3 space-y-2 text-sm">
          {items.map((s) => (
            <li key={s.id} className="space-y-1 rounded-card border border-line p-3">
              <p className="font-semibold text-fg">{s.title} <span className="font-normal text-fg-faint">· {new Date(s.when).toLocaleString()} · {s.taken}/{s.seats} seats · {s.published ? "published" : "draft"}</span></p>
              <div className="flex gap-3">
                <button type="button" className={small} onClick={() => setF({ id: s.id, title: s.title, when: localInput(s.when), place: s.place, link: s.link, seats: String(s.seats), detail: s.detail, published: s.published, repeat: "1" })}>Edit</button>
                <button type="button" className={small} onClick={() => void who(s.id)}>Who's coming</button>
                {s.door && <button type="button" className={small} onClick={() => doorSheet(s)}>Print check-in QR</button>}
                {s.when < Date.now() && <button type="button" className={small} onClick={() => void certs(s)}>Send certificates</button>}
                {s.when < Date.now() && (s.recording ? <span className="self-center text-fg-faint">Recording sent</span> : <button type="button" className={small} onClick={() => void recording(s)}>Send recording</button>)}
                <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => void remove(s)}>Delete</button>
              </div>
              {rsvps[s.id] && <p className="text-fg-soft">{rsvps[s.id].items.length ? rsvps[s.id].items.map((x) => `${x.name} (${x.email})`).join(", ") : "No one yet."}</p>}
              {rsvps[s.id]?.waiting.length > 0 && <p className="text-fg-soft">Waiting list, in order: {rsvps[s.id].waiting.map((x) => `${x.name} (${x.email})`).join(", ")}</p>}
              {rsvps[s.id] && <p className="text-fg-soft">Checked in: {rsvps[s.id].present.length}{rsvps[s.id].feedback.count > 0 && ` · feedback ${rsvps[s.id].feedback.average}/5 from ${rsvps[s.id].feedback.count}`}</p>}
              {rsvps[s.id]?.feedback.comments.map((c, i) => <p key={i} className="text-fg-soft">“{c}”</p>)}
            </li>
          ))}
        </ul>
        <form className="mt-3 grid gap-2 text-sm sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <p className="font-semibold text-fg sm:col-span-2">{f.id ? "Edit session" : "New session"}</p>
          <label className={label}>Title<input required maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={field} /></label>
          <label className={label}>Date and time<input required type="datetime-local" value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} className={field} /></label>
          <label className={label}>Place<input maxLength={200} placeholder="Online, or an address" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} className={field} /></label>
          <label className={label}>Seats<input type="number" min={1} max={1000} value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value })} className={field} /></label>
          <label className={`${label} sm:col-span-2`}>Online link (private, sent only in the confirmation email)<input maxLength={500} placeholder="https://…" value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} className={field} /></label>
          <label className={`${label} sm:col-span-2`}>Details<textarea rows={2} maxLength={1000} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} className={field} /></label>
          {!f.id && <label className={label}>Repeat weekly<select value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value })} className={field}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1)}>{i === 0 ? "Just once" : `${i + 1} weeks in a row`}</option>)}
          </select></label>}
          <label className="flex items-center gap-2 text-fg"><input type="checkbox" checked={f.published} onChange={(e) => setF({ ...f, published: e.target.checked })} /> Published</label>
          <div className="flex gap-3 sm:col-span-2">
            <button type="submit" className={button}>Save session</button>
            {f.id && <button type="button" className={small} onClick={() => setF(blankSession)}>Cancel</button>}
          </div>
          {msg && <p role="status">{msg}</p>}
        </form>
      </details>
    </section>
  );
}

type CalItem = { day: string; time: string; label: string; kind: "workshop" | "session" | "open" };
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const KIND = { workshop: "bg-accent text-on-accent", session: "bg-accent/20 text-fg", open: "border border-dashed border-line text-fg-faint" };

/** A month view of booked workshops, public sessions and open dates. Read-only: edit each in its own section. */
export function CalendarAdmin({ secret }: { secret: string }) {
  const { read } = useOwner(secret);
  const [items, setItems] = useState<CalItem[]>([]);
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  useEffect(() => {
    const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    void Promise.all([
      read<{ items: ReqLite[] }>("workshop-requests"),
      read<{ items: Session[] }>("psessions"),
      read<{ items: { id: string; date: string; slot: string; booked?: string }[] }>("wdates"),
    ]).then(([reqs, sess, dates]) => setItems([
      ...(reqs?.items ?? []).flatMap((r) => (r.booking ? [{ day: dayKey(new Date(r.booking.when)), time: time(r.booking.when), label: `${r.booking.title} · ${r.org}`, kind: "workshop" as const }] : [])),
      ...(sess?.items ?? []).map((s) => ({ day: dayKey(new Date(s.when)), time: time(s.when), label: `${s.title} (${s.taken}/${s.seats})`, kind: "session" as const })),
      ...(dates?.items ?? []).filter((d) => !d.booked).map((d) => ({ day: d.date, time: d.slot, label: "Open date", kind: "open" as const })),
    ]));
  }, [read]);
  const first = (month.getDay() + 6) % 7; // weeks start on Monday
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array.from({ length: first }, () => null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const today = dayKey(new Date());
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Calendar</summary>
        <div className="mt-3 flex items-center justify-between">
          <button type="button" className={small} onClick={() => shift(-1)} aria-label="Previous month">← Prev</button>
          <p className="font-semibold text-fg">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
          <button type="button" className={small} onClick={() => shift(1)} aria-label="Next month">Next →</button>
        </div>
        <div className="mt-2 grid grid-cols-7 gap-1 text-xs">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <p key={d} className="text-center font-semibold text-fg-faint">{d}</p>)}
          {cells.map((d, i) => {
            if (!d) return <div key={i} />;
            const k = dayKey(d);
            const here = items.filter((x) => x.day === k);
            return (
              <div key={i} className={`min-h-16 rounded border p-1 ${k === today ? "border-accent" : "border-line"}`}>
                <p className="text-fg-faint">{d.getDate()}</p>
                {here.map((x, j) => <p key={j} title={`${x.time} ${x.label}`} className={`mt-0.5 truncate rounded px-1 ${KIND[x.kind]}`}>{x.time} {x.label}</p>)}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-fg-faint">Filled: booked workshop · tinted: public session · dashed: open date nobody has taken.</p>
      </details>
    </section>
  );
}

type QuizRow = { lesson: string; lessonTitle: string; q: string; tries: number; misses: number };

/** How often each quiz question is missed, so weak questions or lessons stand out. */
export function QuizReportAdmin({ secret }: { secret: string }) {
  const { read } = useOwner(secret);
  const [courses, setCourses] = useState<{ slug: string; title: string }[]>([]);
  const [slug, setSlug] = useState("");
  const [rows, setRows] = useState<QuizRow[] | null>(null);
  useEffect(() => { void read<{ items: { slug: string; title: string }[] }>("courses").then((d) => d && setCourses(d.items)); }, [read]);
  useEffect(() => {
    if (!slug) { setRows(null); return; }
    void read<{ items: QuizRow[] }>(`quiz-report&slug=${encodeURIComponent(slug)}`).then((d) => setRows(d?.items ?? []));
  }, [slug, read]);
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Quiz report</summary>
        <label className="mt-3 block text-sm font-semibold text-fg">Course<select value={slug} onChange={(e) => setSlug(e.target.value)} className={field}>
          <option value="">Choose a course</option>
          {courses.map((c) => <option key={c.slug} value={c.slug}>{c.title}</option>)}
        </select></label>
        {rows && rows.length === 0 && <p className="mt-2 text-sm text-fg-soft">This course has no quiz questions.</p>}
        {rows && rows.length > 0 && (
          <table className="mt-2 w-full text-sm">
            <thead><tr className="text-left text-fg-faint"><th className="py-1">Lesson · question</th><th className="py-1 text-right">Attempts</th><th className="py-1 text-right">Missed</th></tr></thead>
            <tbody>
              {rows.map((x, i) => {
                const rate = x.tries ? Math.round((x.misses / x.tries) * 100) : 0;
                return (
                  <tr key={i} className="border-t border-line">
                    <td className="py-1 text-fg"><span className="text-fg-faint">{x.lessonTitle} · </span>{x.q}</td>
                    <td className="py-1 text-right text-fg-soft">{x.tries}</td>
                    <td className={`py-1 text-right ${rate >= 50 ? "font-semibold text-red-600" : "text-fg-soft"}`}>{x.misses}{x.tries > 0 && ` (${rate}%)`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </details>
    </section>
  );
}

/** The trainer's calendar feed, the CSV export for accounting, and a month's numbers on screen. */
export function OpsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [feed, setFeed] = useState("");
  const [month, setMonth] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); });
  const [stats, setStats] = useState<{ label: string; lines: string[] } | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { void read<{ label: string; lines: string[] }>(`month-stats&month=${month}`).then(setStats); }, [month, read]);
  async function showFeed() { const d = await read<{ url: string }>("cal-feed-link"); if (d) setFeed(d.url); }
  async function rotate() {
    if (!window.confirm("Make a new calendar link? The old one stops working, so you'll need to add the new one to your calendar.")) return;
    const r = await send("cal-feed-link", { rotate: true });
    if (r.ok) setFeed(String(r.data?.url ?? ""));
  }
  async function csv() {
    setMsg("");
    const r = await fetch("/api/community?action=invoices-csv", { headers: { authorization: `Bearer ${secret}` } });
    if (!r.ok) { setMsg("The export didn't work."); return; }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "workshops.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Numbers, calendar feed and export</summary>
        <div className="mt-3 space-y-4 text-sm">
          <div className="space-y-1">
            <label className="font-semibold text-fg">Month <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="rounded-lg border border-line bg-canvas px-2 py-1" /></label>
            {stats && <ul className="list-disc pl-5 text-fg-soft">{stats.lines.map((l) => <li key={l}>{l}</li>)}</ul>}
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-fg">Calendar feed</p>
            <p className="text-fg-soft">Add this private link to Google Calendar or Outlook ("subscribe from URL") to see booked workshops and public sessions.</p>
            {feed ? <input readOnly value={feed} onFocus={(e) => e.target.select()} className={field} /> : <button type="button" className={small} onClick={() => void showFeed()}>Show my calendar link</button>}
            {feed && <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => void rotate()}>Make a new link</button>}
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-fg">Export</p>
            <button type="button" className={small} onClick={() => void csv()}>Download requests and invoices (CSV)</button>
            {msg && <p role="status">{msg}</p>}
          </div>
        </div>
      </details>
    </section>
  );
}

type Impact = { email: string; name: string; org: string; workshops: number; people: number; certs: number; rating: number | null; sent: boolean };
type NoShow = { sessions: { id: string; title: string; when: number; seats: number; present: number; rate: number | null }[]; repeat: { email: string; missed: number }[] };
type MailKey = "reminder" | "feedback" | "waitlist";
type Found = {
  requests: { id: string; org: string; name: string; email: string; status: string; when: number | null; invoice: number | null }[];
  sessions: { id: string; title: string; when: number }[];
  people: { session: string; title: string; when: number; name: string; email: string }[];
};
const MAIL_LABEL: Record<MailKey, string> = { reminder: "Session reminder", feedback: "Session feedback ask", waitlist: "Seat freed from the waiting list" };

/** Batch 6 (docs/superpowers/specs/2026-12-06-workshops-6-design.md): blackout days, no-shows, host impact, trainer page,
 * certificate revoke, email wording and search. */
export function StudioAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [msg, setMsg] = useState("");
  const [days, setDays] = useState<string[]>([]);
  const [day, setDay] = useState("");
  const [shows, setShows] = useState<NoShow | null>(null);
  const [year, setYear] = useState(new Date().getFullYear());
  const [hosts, setHosts] = useState<Impact[]>([]);
  const [me, setMe] = useState({ name: "", bio: "" });
  const [cert, setCert] = useState("");
  const [texts, setTexts] = useState<Record<MailKey, string>>({ reminder: "", feedback: "", waitlist: "" });
  const [defaults, setDefaults] = useState<Record<MailKey, string>>({ reminder: "", feedback: "", waitlist: "" });
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    void read<{ days: string[] }>("blackout").then((d) => d && setDays(d.days));
    void read<NoShow>("noshow-report").then(setShows);
    void read<{ name: string; bio: string }>("trainer").then((d) => d && setMe({ name: d.name, bio: d.bio }));
    void read<{ defaults: Record<MailKey, string>; texts: Partial<Record<MailKey, string>> }>("mail-texts").then((d) => {
      if (d) { setDefaults(d.defaults); setTexts({ reminder: "", feedback: "", waitlist: "", ...d.texts }); }
    });
  }, [open, read]);
  useEffect(() => { if (open) void read<{ hosts: Impact[] }>(`impact&year=${year}`).then((d) => d && setHosts(d.hosts)); }, [open, year, read]);
  async function done(p: Promise<{ ok: boolean; error?: string }>, ok: string) { const r = await p; setMsg(r.ok ? ok : r.error ?? "That didn't work."); return r.ok; }
  async function saveDays(next: string[]) {
    const r = await send("blackout-save", { days: next });
    if (r.ok) setDays((r.data?.days as string[]) ?? next);
    setMsg(r.ok ? "Blackout days saved." : r.error ?? "That didn't work.");
  }
  async function sendImpact(h: Impact) {
    if (!window.confirm(`Email ${h.name} (${h.email}) their ${year} summary: ${h.workshops} workshops, ${h.people} people? It can only be sent once a year.`)) return;
    if (await done(send("impact-send", { year, email: h.email }), `Summary sent to ${h.email}.`)) setHosts(hosts.map((x) => (x.email === h.email ? { ...x, sent: true } : x)));
  }
  async function revoke(undo: boolean) {
    if (!cert.trim()) return;
    if (!undo && !window.confirm("Revoke this certificate? Its page will say it is no longer valid. You can restore it later.")) return;
    const r = await send("cert-revoke", { id: cert, undo });
    setMsg(r.ok ? `${undo ? "Restored" : "Revoked"}: ${String(r.data?.name)}, ${String(r.data?.course)}.` : r.error ?? "That didn't work.");
  }
  async function search() { setFound(await read<Found>(`admin-search&q=${encodeURIComponent(q)}`)); }
  const preview = (k: MailKey) => (texts[k].trim() || defaults[k]).replaceAll("{name}", "Sara").replaceAll("{title}", "Getting started with AI");
  const when = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString() : "no date");
  const h = "font-semibold text-fg";
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Search, blackout days, no-shows, impact and more</summary>
        <div className="mt-3 space-y-6 text-sm">
          {msg && <p role="status" className="text-accent">{msg}</p>}
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
            <p className={h}>Search</p>
            <div className="flex gap-2"><input aria-label="Search requests, sessions and people" placeholder="Name, email, organisation, invoice number or session" value={q} onChange={(e) => setQ(e.target.value)} className={field} /><button type="submit" className={small}>Search</button></div>
            {found && (
              <ul className="space-y-1 text-fg-soft">
                {found.requests.map((r) => <li key={r.id}>Request: <strong className="text-fg">{r.org}</strong> · {r.name} ({r.email}) · {r.status} · {when(r.when)}{r.invoice ? ` · invoice ${r.invoice}` : ""}</li>)}
                {found.sessions.map((s) => <li key={s.id}>Session: <strong className="text-fg">{s.title}</strong> · {when(s.when)}</li>)}
                {found.people.map((p, i) => <li key={i}>Sign-up: <strong className="text-fg">{p.name}</strong> ({p.email}) · {p.title}, {when(p.when)}</li>)}
                {!found.requests.length && !found.sessions.length && !found.people.length && <li>Nothing found.</li>}
              </ul>
            )}
          </form>
          <div className="space-y-2">
            <p className={h}>Blackout days</p>
            <p className="text-fg-soft">Open dates on these days are hidden from hosts, and no sessions are announced for them.</p>
            <ul className="flex flex-wrap gap-2">{days.map((d) => <li key={d} className="rounded-full border border-line px-3 py-1">{d} <button type="button" aria-label={`Remove ${d}`} className="text-red-600" onClick={() => void saveDays(days.filter((x) => x !== d))}>×</button></li>)}</ul>
            <div className="flex gap-2"><input type="date" aria-label="Blackout day" value={day} onChange={(e) => setDay(e.target.value)} className="rounded-lg border border-line bg-canvas px-2 py-1" /><button type="button" className={small} disabled={!day} onClick={() => { void saveDays([...days, day]); setDay(""); }}>Add day</button></div>
          </div>
          {shows && (
            <div className="space-y-2">
              <p className={h}>Who shows up</p>
              <ul className="space-y-1 text-fg-soft">{shows.sessions.map((s) => <li key={s.id}>{s.title}, {when(s.when)}: {s.present} of {s.seats} came{s.rate !== null ? ` (${s.rate}%)` : ""}</li>)}</ul>
              {shows.repeat.length > 0 && <p className="text-fg-soft">Missed 2 or more (passed over when a seat frees up): {shows.repeat.map((x) => `${x.email} (${x.missed})`).join(", ")}</p>}
              {!shows.sessions.length && <p className="text-fg-soft">No past sessions yet.</p>}
            </div>
          )}
          <div className="space-y-2">
            <p className={h}>Yearly host summary <select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="ml-2 rounded-lg border border-line bg-canvas px-2 py-1">{[0, 1, 2].map((n) => <option key={n}>{new Date().getFullYear() - n}</option>)}</select></p>
            <ul className="space-y-1">{hosts.map((x) => (
              <li key={x.email} className="flex flex-wrap items-center gap-2 text-fg-soft">
                <span><strong className="text-fg">{x.org}</strong> · {x.name} · {x.workshops} workshops · {x.people} people · {x.certs} certificates{x.rating !== null ? ` · ${x.rating}/5` : ""}</span>
                {x.sent ? <span className="text-fg-faint">Sent</span> : <button type="button" className={small} onClick={() => void sendImpact(x)}>Send summary</button>}
              </li>
            ))}{!hosts.length && <li className="text-fg-soft">No workshops held that year.</li>}</ul>
          </div>
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void done(send("trainer-save", me), "Trainer page saved."); }}>
            <p className={h}>Trainer page <a href="/trainer" target="_blank" rel="noreferrer" className="font-normal text-accent hover:underline">open /trainer</a></p>
            <input aria-label="Your name" maxLength={80} placeholder="Your name" value={me.name} onChange={(e) => setMe({ ...me, name: e.target.value })} className={field} />
            <textarea aria-label="Short bio" rows={3} maxLength={2000} placeholder="A short bio for hosts deciding to book you" value={me.bio} onChange={(e) => setMe({ ...me, bio: e.target.value })} className={field} />
            <button type="submit" className={small}>Save trainer page</button>
          </form>
          <div className="space-y-2">
            <p className={h}>Revoke a certificate</p>
            <input aria-label="Certificate link or ID" placeholder="Certificate link or ID" value={cert} onChange={(e) => setCert(e.target.value)} className={field} />
            <div className="flex gap-2"><button type="button" className="text-sm text-red-600 hover:underline" onClick={() => void revoke(false)}>Revoke</button><button type="button" className={small} onClick={() => void revoke(true)}>Restore</button></div>
          </div>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void done(send("mail-texts-save", { texts }), "Email wording saved."); }}>
            <p className={h}>Email wording</p>
            <p className="text-fg-soft">The opening paragraph of each email. Use {"{name}"} and {"{title}"}. Leave it empty for the built-in wording.</p>
            {(Object.keys(MAIL_LABEL) as MailKey[]).map((k) => (
              <div key={k} className="space-y-1">
                <label className="block font-semibold text-fg">{MAIL_LABEL[k]}<textarea rows={2} maxLength={600} placeholder={defaults[k]} value={texts[k]} onChange={(e) => setTexts({ ...texts, [k]: e.target.value })} className={field} /></label>
                <p className="rounded-lg bg-panel px-3 py-2 text-fg-soft">Preview: {preview(k)}</p>
              </div>
            ))}
            <button type="submit" className={small}>Save wording</button>
          </form>
        </div>
      </details>
    </section>
  );
}
