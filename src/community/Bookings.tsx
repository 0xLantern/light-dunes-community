import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Check, Printer } from "lucide-react";
import qrcode from "qrcode-generator";
import { get, post } from "./api";
import { Frame, InlineSignIn } from "./Courses";
import { downloadIcs } from "./ics";
import { lang, t } from "./i18n";

// The host's private booking page and the attendees' door page (api/_bookings.ts, api/_hosting.ts).

type Addon = { id: string; name: string; price: number };
type Proposal = { format: string; length: string; size: string; price: string; includes: string; acceptedAt?: number; addons?: Addon[] };
type Booking = { title: string; when: number; place: string; prep: string; days?: number[] };
type Invoice = {
  number: number; date: string; due: string; currency: string; items: { label: string; amount: number }[];
  status?: "sent" | "paid"; paid?: number; payUrl?: string;
};
type HostPrep = { room: string; av: string; questions: string; at: number };
type Past = { title: string; when: number; invoice: { number: number; total: number; currency: string; status: string | null } | null; feedback: number | null };
type HostView = {
  org: string; name: string; status: string; proposal: Proposal | null; booking: Booking | null; checklist: string[]; attendUrl: string | null; hostPrep: HostPrep | null;
  history?: Past[];
  openDates?: { id: string; date: string; slot: string }[];
  reschedule?: { date: string; slot: string; note: string } | null;
  invoice?: Invoice | null;
  sender?: { name: string; country: string; email: string } | null;
  progress?: { before: number | null; after: number | null; answers: number } | null;
  /** Batch 7: terms, the cancellation policy, a cancel, the code given, the host's bundle and the survey link to share. */
  terms?: string | null;
  termsAccepted?: { name: string; at: number } | null;
  policy?: Tier[];
  cancel?: { at: number; percent: number; fee: number | null; reason: string } | null;
  code?: { code: string; kind: "promo" | "sponsor"; sponsor: string | null } | null;
  bundle?: { name: string; size: number; used: number } | null;
  surveyUrl?: string | null;
  /** Batch 8: credit notes, the deposit still to pay, the add-ons picked, and a delete request already sent. */
  credits?: { number: number; date: string; amount: number; reason: string }[];
  deposit?: { percent: number; amount: number; currency: string; paid: boolean; url: string | null } | null;
  addons?: Addon[];
  eraseAsked?: number | null;
};
type Tier = { days: number; percent: number };
const DAY = 86_400_000;
const dateOnly = (ms: number) => new Date(ms).toLocaleDateString(lang === "ar" ? "ar-AE" : undefined, { day: "numeric", month: "long", year: "numeric" });

/** The owner's cancellation tiers, most days first. */
function Policy({ tiers }: { tiers: Tier[] }) {
  if (!tiers.length) return null;
  return (
    <div className="text-sm text-fg-soft">
      <p className="font-semibold text-fg">{t("Cancellation policy")}</p>
      <ul className="list-disc ps-5">{tiers.map((x) => <li key={x.days}>{x.days} {t("or more days before")}: {x.percent ? `${x.percent}% ${t("of the invoice")}` : t("no fee")}</li>)}</ul>
    </div>
  );
}

/** A host cancels a future booking; the policy sets the fee. */
function CancelBooking({ tok, view, onDone }: { tok: string; view: HostView; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const b = view.booking!;
  const left = Math.floor((b.when - Date.now()) / DAY);
  const percent = (view.policy ?? []).find((x) => left >= x.days)?.percent ?? 0;
  const inv = view.invoice;
  const fee = inv ? (inv.items.reduce((n, x) => n + x.amount, 0) * percent) / 100 : null;
  async function go(e: FormEvent) {
    e.preventDefault();
    if (!window.confirm(t("Cancel the workshop? This can't be undone."))) return;
    setBusy(true);
    setMsg("");
    try { await post("booking-cancel", { t: tok, reason }); onDone(); } catch (err) { setMsg(errText(err)); } finally { setBusy(false); }
  }
  return (
    <details className="text-[15px]">
      <summary className="cursor-pointer font-semibold text-fg-soft">{t("Need to cancel?")}</summary>
      <form onSubmit={go} className="mt-3 space-y-2">
        <Policy tiers={view.policy ?? []} />
        <p className="text-sm text-fg">{t("If you cancel today")} ({left} {t("days before")}): {percent ? `${percent}%` : t("no fee")}{fee !== null && percent ? ` (${inv!.currency} ${fee.toFixed(2)})` : ""}</p>
        <label className="block text-sm text-fg-soft">{t("Why are you cancelling? (optional)")}<textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
        <button type="submit" className="rounded-full border border-red-600 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60" disabled={busy}>{t("Cancel the workshop")}</button>
        {msg && <p className="text-sm text-red-600" role="alert">{msg}</p>}
      </form>
    </details>
  );
}

/** A promo or sponsor code, given once. */
function CodeForm({ tok, view, onDone }: { tok: string; view: HostView; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  if (view.code) return <p className="text-sm text-fg-soft">{view.code.kind === "sponsor" ? `${t("Sponsored by")} ${view.code.sponsor}` : `${t("Promo code")} ${view.code.code} ${t("is on this booking.")}`}</p>;
  if (view.invoice?.status === "paid" || view.status === "cancelled") return null;
  async function apply(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    try { await post("booking-code", { t: tok, code }); onDone(); } catch (err) { setMsg(errText(err)); }
  }
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-accent">{t("Have a promo or sponsor code?")}</summary>
      <form onSubmit={apply} className="mt-2 flex flex-wrap gap-2">
        <input aria-label={t("Code")} required maxLength={20} dir="ltr" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className={`${field} max-w-48`} />
        <button type="submit" className={button}>{t("Apply")}</button>
        {msg && <p className="w-full text-red-600" role="alert">{msg}</p>}
      </form>
    </details>
  );
}

/** The host's invoice, printable on its own (the sender block is name, UAE and email only). */
function InvoiceCard({ inv, sender, org, name, printing, onPrint }: {
  inv: Invoice; sender: HostView["sender"]; org: string; name: string; printing: boolean; onPrint: () => void;
}) {
  const total = inv.items.reduce((n, x) => n + x.amount, 0);
  const money = (n: number) => `${inv.currency} ${n.toFixed(2)}`;
  return (
    <section className={`${card} ${printing ? "print:border-0" : "print:hidden"}`} aria-labelledby="invoice">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="invoice" className="font-display text-xl font-semibold text-fg">{t("Invoice")} {inv.number}</h2>
        <p className="text-sm font-semibold text-fg-soft">{inv.status === "paid" ? t("Paid") : `${t("Due")} ${inv.due}`}</p>
      </div>
      <div className="grid gap-3 text-sm text-fg-soft sm:grid-cols-2">
        {sender && <p><span className="font-semibold text-fg">{t("From")}</span><br />{sender.name}<br />{t("United Arab Emirates")}<br /><span dir="ltr">{sender.email}</span></p>}
        <p><span className="font-semibold text-fg">{t("Bill to")}</span><br />{org}<br />{name}<br />{t("Invoice date")} {inv.date}</p>
      </div>
      <table className="w-full text-[15px]">
        <tbody>
          {inv.items.map((x, i) => <tr key={i} className="border-b border-line"><td className="py-1.5 text-fg-soft">{x.label}</td><td className="py-1.5 text-end text-fg" dir="ltr">{money(x.amount)}</td></tr>)}
          <tr><th className="py-1.5 text-start text-fg">{t("Total")}</th><th className="py-1.5 text-end text-fg" dir="ltr">{money(total)}</th></tr>
          {!!inv.paid && inv.status !== "paid" && <>
            <tr><td className="py-1 text-fg-soft">{t("Paid so far")}</td><td className="py-1 text-end text-fg" dir="ltr">{money(inv.paid)}</td></tr>
            <tr><th className="py-1 text-start text-fg">{t("Balance")}</th><th className="py-1 text-end text-fg" dir="ltr">{money(total - inv.paid)}</th></tr>
          </>}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-3 print:hidden">
        {inv.payUrl && inv.status !== "paid" && <a href={inv.payUrl} target="_blank" rel="noopener noreferrer" className={button}>{t("Pay now")}</a>}
        <button type="button" className={`${button} inline-flex items-center gap-2`} onClick={onPrint}><Printer size={16} aria-hidden /> {t("Print or save as PDF")}</button>
      </div>
    </section>
  );
}

/** Ask to move a booked workshop to one of the open dates; the owner approves or declines by email. */
function Reschedule({ tok, view, onDone }: { tok: string; view: HostView; onDone: () => void }) {
  const [dateId, setDateId] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  if (view.reschedule) {
    return <p className="text-[15px] text-fg-soft" role="status">{t("You asked to move it to")} {view.reschedule.date} ({view.reschedule.slot}). {t("We'll email you once we've checked.")}</p>;
  }
  if (!view.openDates?.length) return null;
  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try { await post("booking-reschedule", { t: tok, dateId, note }); onDone(); } catch (err) { setMsg(errText(err)); } finally { setBusy(false); }
  }
  return (
    <details className="text-[15px]">
      <summary className="cursor-pointer font-semibold text-accent">{t("Need a different date?")}</summary>
      <form onSubmit={ask} className="mt-3 space-y-2">
        <label className="block text-sm text-fg-soft">{t("Pick an open date")}
          <select required value={dateId} onChange={(e) => setDateId(e.target.value)} className={field}>
            <option value="">{t("Choose…")}</option>
            {view.openDates.map((d) => <option key={d.id} value={d.id}>{d.date} · {d.slot}</option>)}
          </select>
        </label>
        <label className="block text-sm text-fg-soft">{t("Anything we should know? (optional)")}<textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
        <button type="submit" className={button} disabled={busy}>{t("Ask to move it")}</button>
        {msg && <p className="text-sm text-fg-soft" role="status">{msg}</p>}
      </form>
    </details>
  );
}
type DoorView = {
  title: string; org: string; when: number; place: string; signedIn: boolean; present: boolean; materials: { label: string; url: string }[];
  feedbackGiven: boolean; canFeedback: boolean; presurveyGiven: boolean; photos?: string[];
  homework?: { text: string; given: boolean } | null;
};

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60";
const card = "space-y-3 rounded-card border border-line bg-panel p-5";
const errText = (e: unknown) => (e instanceof Error ? e.message : t("Something went wrong. Try again."));
const when = (ms: number) =>
  new Date(ms).toLocaleString(lang === "ar" ? "ar-AE" : undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** The sign-in code is drawn here, so the secret link never goes to another site. */
function Qr({ url }: { url: string }) {
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  return <img src={qr.createDataURL(6, 4)} alt={t("QR code for attendees to sign in")} className="mx-auto h-56 w-56 [image-rendering:pixelated]" />;
}

/** What the host tells us about the room before the day. */
function HostPrepForm({ tok, saved, onSaved }: { tok: string; saved: HostPrep | null; onSaved: (p: HostPrep) => void }) {
  const [f, setF] = useState({ room: saved?.room ?? "", av: saved?.av ?? "", questions: saved?.questions ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDone(false);
    try {
      const r = await post<{ hostPrep: HostPrep }>("host-prep", { t: tok, ...f });
      onSaved(r.hostPrep);
      setDone(true);
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={submit} className={`${card} print:hidden`} aria-labelledby="prep">
      <h2 id="prep" className="font-display text-xl font-semibold text-fg">{t("Help us prepare")}</h2>
      <p className="text-[15px] text-muted">{t("A few details about the room and your team help us plan the day. You can change them any time.")}</p>
      <label className="block text-sm font-semibold text-fg">{t("The room (size, layout, parking)")}<textarea rows={2} maxLength={500} value={f.room} onChange={set("room")} className={field} /></label>
      <label className="block text-sm font-semibold text-fg">{t("Screen, projector and Wi-Fi")}<textarea rows={2} maxLength={500} value={f.av} onChange={set("av")} className={field} /></label>
      <label className="block text-sm font-semibold text-fg">{t("Questions your team wants answered")}<textarea rows={3} maxLength={1000} value={f.questions} onChange={set("questions")} className={field} /></label>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {done && <p className="text-sm font-semibold text-fg" role="status">{t("Saved. Thank you!")}</p>}
      <button type="submit" className={button} disabled={busy}>{busy ? t("Saving…") : t("Save")}</button>
    </form>
  );
}

/** /workshops/booking?t=: the host's private page. */
export function BookingPage() {
  const tok = new URLSearchParams(window.location.search).get("t") ?? "";
  const [view, setView] = useState<HostView | null | "missing">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [agree, setAgree] = useState(false);
  const [signer, setSigner] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const load = () => get<HostView>("booking", { t: tok, lang }).then(setView, () => setView("missing"));
  useEffect(() => { void load(); }, [tok]);
  // Print either the door code or the invoice, not both.
  const [printing, setPrinting] = useState<"door" | "invoice">("door");
  useEffect(() => {
    const reset = () => setPrinting("door");
    window.addEventListener("afterprint", reset);
    return () => window.removeEventListener("afterprint", reset);
  }, []);
  const printPart = (part: "door" | "invoice") => { setPrinting(part); setTimeout(() => window.print(), 0); };
  async function accept() {
    setBusy(true);
    setError("");
    try { await post("proposal-accept", { t: tok, agree, name: signer, addons: picked }); await load(); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }
  if (view === null) return <Frame><p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p></Frame>;
  if (view === "missing") return <Frame><p className="text-[15px] text-muted">{t("This link doesn't work. Reply to our email and we'll send a new one.")}</p></Frame>;
  const { proposal: p, booking: b } = view;
  return (
    <Frame>
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="space-y-1 print:hidden">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{t("Workshop for")} {view.org}</p>
          <h1 className="font-display text-3xl font-semibold text-fg">{b ? b.title : t("Your workshop")}</h1>
          <p className="text-[15px] text-muted">{t("Hi")} {view.name}. {t("Everything for your workshop is on this page. Keep the link private.")}</p>
        </header>

        {view.deposit && !view.deposit.paid && view.status !== "cancelled" && (
          <div className="space-y-2 rounded-card border border-accent bg-accent/10 p-4 print:hidden" role="status">
            <p className="text-[15px] font-semibold text-fg">{t("Your booking is confirmed once the deposit is paid.")}</p>
            <p className="text-[15px] text-fg-soft">{t("Deposit")} ({view.deposit.percent}%): <span dir="ltr">{view.deposit.currency} {view.deposit.amount.toFixed(2)}</span></p>
            {view.deposit.url && <a href={view.deposit.url} target="_blank" rel="noopener noreferrer" className={`${button} inline-block`}>{t("Pay the deposit")}</a>}
          </div>
        )}

        {b ? (
          <section className={`${card} print:hidden`} aria-labelledby="booked">
            <h2 id="booked" className="font-display text-xl font-semibold text-fg">{t("Booked")}</h2>
            <dl className="grid gap-x-4 gap-y-1 text-[15px] sm:grid-cols-[8rem_1fr]">
              <dt className="font-semibold text-fg">{t("When")}</dt><dd className="text-fg-soft">{when(b.when)}</dd>
              {b.days?.map((d, i) => <Fragment key={d}><dt className="font-semibold text-fg">{t("Day")} {i + 2}</dt><dd className="text-fg-soft">{when(d)}</dd></Fragment>)}
              {b.place && <><dt className="font-semibold text-fg">{t("Where")}</dt><dd className="text-fg-soft">{b.place}</dd></>}
            </dl>
            {view.status === "cancelled" && view.cancel && (
              <p className="rounded-lg border border-red-300 px-3 py-2 text-[15px] text-fg" role="status">
                {t("Cancelled on")} {dateOnly(view.cancel.at)}.{view.cancel.fee !== null && view.invoice ? ` ${t("Cancellation fee")}: ${view.invoice.currency} ${view.cancel.fee.toFixed(2)}.` : ""}
              </p>
            )}
            {view.status === "booked" && b.when > Date.now() && <Reschedule tok={tok} view={view} onDone={() => void load()} />}
            {view.termsAccepted && <p className="text-sm text-fg-faint">{t("Terms accepted by")} {view.termsAccepted.name} · {dateOnly(view.termsAccepted.at)}</p>}
            {!!view.addons?.length && <p className="text-sm text-fg-soft">{t("Add-ons")}: {view.addons.map((a) => a.name).join(", ")}</p>}
            {view.bundle && <p className="text-sm text-fg-soft">{t("Your bundle")}: {view.bundle.name} · {view.bundle.used} {t("of")} {view.bundle.size} {t("used")}</p>}
            {b.prep && <p className="whitespace-pre-line text-[15px] text-fg-soft">{b.prep}</p>}
            <button type="button" className={button}
              onClick={() => downloadIcs({ id: `workshop-${tok.slice(0, 12)}`, title: b.title, at: b.when, place: b.place, link: window.location.href, detail: b.prep })}>
              {t("Add to calendar")}
            </button>
          </section>
        ) : p ? (
          <section className={card} aria-labelledby="proposal">
            <h2 id="proposal" className="font-display text-xl font-semibold text-fg">{t("Our proposal")}</h2>
            <dl className="grid gap-x-4 gap-y-1 text-[15px] sm:grid-cols-[8rem_1fr]">
              {p.format && <><dt className="font-semibold text-fg">{t("Format")}</dt><dd className="text-fg-soft">{p.format}</dd></>}
              {p.length && <><dt className="font-semibold text-fg">{t("Length")}</dt><dd className="text-fg-soft">{p.length}</dd></>}
              {p.size && <><dt className="font-semibold text-fg">{t("Group size")}</dt><dd className="text-fg-soft">{p.size}</dd></>}
              <dt className="font-semibold text-fg">{t("Price")}</dt><dd className="text-fg-soft">{p.price}</dd>
            </dl>
            {p.includes && <p className="whitespace-pre-line text-[15px] text-fg-soft">{p.includes}</p>}
            {!!p.addons?.length && (p.acceptedAt
              ? !!view.addons?.length && <p className="text-[15px] text-fg-soft">{t("Add-ons")}: {view.addons.map((a) => a.name).join(", ")}</p>
              : (
                <fieldset className="space-y-1">
                  <legend className="text-sm font-semibold text-fg">{t("Optional add-ons")}</legend>
                  {p.addons.map((a) => (
                    <label key={a.id} className="flex items-center gap-2 text-[15px] text-fg-soft">
                      <input type="checkbox" checked={picked.includes(a.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))} />
                      {a.name} <span dir="ltr">(+{a.price.toFixed(2)})</span>
                    </label>
                  ))}
                </fieldset>
              ))}
            <Policy tiers={view.policy ?? []} />
            {p.acceptedAt
              ? <p className="flex items-center gap-2 text-[15px] font-semibold text-fg" role="status"><Check size={18} aria-hidden className="text-accent" /> {t("Accepted. We'll confirm the date with you.")}</p>
              : view.terms ? (
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void accept(); }}>
                  <p className="text-sm font-semibold text-fg">{t("Terms")}</p>
                  <div className="max-h-48 overflow-y-auto whitespace-pre-line rounded-lg border border-line p-3 text-sm text-fg-soft" tabIndex={0}>{view.terms}</div>
                  <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" required checked={agree} onChange={(e) => setAgree(e.target.checked)} /> {t("I agree to the terms")}</label>
                  <label className="block text-sm font-semibold text-fg">{t("Your full name")}<input required minLength={2} maxLength={80} autoComplete="name" value={signer} onChange={(e) => setSigner(e.target.value)} className={field} /></label>
                  <button type="submit" className={button} disabled={busy}>{busy ? t("Accepting…") : t("Accept the proposal")}</button>
                </form>
              )
              : <button type="button" className={button} disabled={busy} onClick={() => void accept()}>{busy ? t("Accepting…") : t("Accept the proposal")}</button>}
            {view.termsAccepted && <p className="text-sm text-fg-faint">{t("Terms accepted by")} {view.termsAccepted.name} · {dateOnly(view.termsAccepted.at)}</p>}
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          </section>
        ) : (
          <p className={`${card} text-[15px] text-muted`}>{t("We're preparing a proposal for you. We'll email you when it's ready.")}</p>
        )}

        {b && (
          <section className={`${card} print:hidden`} aria-labelledby="checklist">
            <h2 id="checklist" className="font-display text-xl font-semibold text-fg">{t("Before the day")}</h2>
            <ul className="space-y-1.5 text-[15px] text-fg-soft">
              {view.checklist.map((c) => <li key={c} className="flex gap-2"><Check size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />{c}</li>)}
            </ul>
            {view.surveyUrl && (
              <label className="block text-sm text-fg-soft">{t("Share this two-minute survey with your team before the day, so we can pitch it right:")}
                <input readOnly dir="ltr" value={view.surveyUrl} onFocus={(e) => e.target.select()} className={field} />
              </label>
            )}
            {view.status === "booked" && b.when > Date.now() && <CancelBooking tok={tok} view={view} onDone={() => void load()} />}
          </section>
        )}

        {(b || p) && <div className="print:hidden"><CodeForm tok={tok} view={view} onDone={() => void load()} /></div>}

        {(b || p?.acceptedAt) && <HostPrepForm tok={tok} saved={view.hostPrep} onSaved={(hp) => setView({ ...view, hostPrep: hp })} />}

        {view.invoice && <InvoiceCard inv={view.invoice} sender={view.sender} org={view.org} name={view.name} printing={printing === "invoice"} onPrint={() => printPart("invoice")} />}

        {view.invoice && !!view.credits?.length && (
          <section className={`${card} print:hidden`} aria-labelledby="credits">
            <h2 id="credits" className="font-display text-xl font-semibold text-fg">{t("Credit notes")}</h2>
            <ul className="space-y-1 text-[15px] text-fg-soft">
              {view.credits.map((c) => <li key={c.number}>{t("Credit note")} {c.number} · {c.date} · <span dir="ltr">{view.invoice!.currency} {c.amount.toFixed(2)}</span> · {c.reason}</li>)}
            </ul>
          </section>
        )}

        {view.progress && view.progress.before !== null && view.progress.after !== null && (
          <section className={`${card} print:hidden`} aria-labelledby="progress">
            <h2 id="progress" className="font-display text-xl font-semibold text-fg">{t("How your team's confidence changed")}</h2>
            <p className="text-[15px] text-fg-soft">{t("Before the workshop")}: <strong className="text-fg">{view.progress.before}/5</strong> · {t("After")}: <strong className="text-fg">{view.progress.after}/5</strong></p>
            <p className="text-sm text-fg-faint">{t("From the questions people answered at the door and with their feedback.")} ({view.progress.answers})</p>
          </section>
        )}

        {view.history && view.history.length > 0 && (
          <section className={`${card} print:hidden`} aria-labelledby="history">
            <h2 id="history" className="font-display text-xl font-semibold text-fg">{t("Your past workshops with us")}</h2>
            <ul className="space-y-2 text-[15px]">
              {view.history.map((h, i) => (
                <li key={i} className="text-fg-soft">
                  <span className="font-semibold text-fg">{h.title}</span> · {when(h.when)}
                  {h.feedback !== null && <> · {t("Team rating")} {h.feedback}/5</>}
                  {h.invoice && <> · {t("Invoice")} {h.invoice.number}: {h.invoice.currency} {h.invoice.total.toFixed(2)}{h.invoice.status === "paid" ? ` (${t("paid")})` : ""}</>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {b && view.attendUrl && (
          <section className={`${card} text-center ${printing === "door" ? "print:border-0" : "print:hidden"}`} aria-labelledby="door">
            <h2 id="door" className="font-display text-xl font-semibold text-fg">{t("Sign in at the door")}</h2>
            <p className="text-[15px] text-fg-soft">{t("Print this or show it on a screen. Attendees scan it to sign in, get the slides and handouts, and receive a certificate.")}</p>
            <Qr url={view.attendUrl} />
            <p className="break-all text-xs text-fg-faint" dir="ltr">{view.attendUrl}</p>
            <button type="button" className={`${button} inline-flex items-center gap-2 print:hidden`} onClick={() => printPart("door")}><Printer size={16} aria-hidden /> {t("Print")}</button>
          </section>
        )}

        <MyData tok={tok} asked={view.eraseAsked ?? null} onDone={() => void load()} />
      </div>
    </Frame>
  );
}

/** The host's own data: download it, or ask us to delete it (the owner erases it after checking). */
function MyData({ tok, asked, onDone }: { tok: string; asked: number | null; onDone: () => void }) {
  const [msg, setMsg] = useState("");
  async function ask() {
    if (!window.confirm(t("Ask us to delete your details? We keep invoices for our accounts, without your name or contact details."))) return;
    setMsg("");
    try { await post("booking-erase-ask", { t: tok }); onDone(); } catch (err) { setMsg(errText(err)); }
  }
  return (
    <details className="text-sm print:hidden">
      <summary className="cursor-pointer font-semibold text-fg-soft">{t("Your data")}</summary>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <a href={`/api/community?action=booking-export&t=${encodeURIComponent(tok)}`} className="font-semibold text-accent hover:underline">{t("Download my data")}</a>
        {asked ? <span className="text-fg-faint" role="status">{t("You asked us to delete your data. We'll email you when it's done.")}</span>
          : <button type="button" className="font-semibold text-red-700 hover:underline" onClick={() => void ask()}>{t("Ask us to delete my data")}</button>}
      </div>
      {msg && <p className="mt-1 text-red-600" role="alert">{msg}</p>}
    </details>
  );
}

/** After the workshop starts: one task, one answer per person. */
function Homework({ id, k, hw, onDone }: { id: string; k: string; hw: { text: string; given: boolean }; onDone: () => void }) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try { await post("homework-submit", { id, k, answer }); onDone(); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  return (
    <section className={card} aria-labelledby="homework">
      <h2 id="homework" className="font-display text-xl font-semibold text-fg">{t("Homework")}</h2>
      <p className="whitespace-pre-line text-[15px] text-fg-soft">{hw.text}</p>
      {hw.given ? <p className="text-sm font-semibold text-fg" role="status">{t("Answer sent. The trainer will reply by email.")}</p> : (
        <form onSubmit={submit} className="space-y-2">
          <label className="block text-sm font-semibold text-fg">{t("Your answer")}<textarea required minLength={2} rows={4} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} className={field} /></label>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button type="submit" className={button} disabled={busy}>{busy ? t("Sending…") : t("Send")}</button>
        </form>
      )}
    </section>
  );
}

type CrewView = {
  name: string; org: string; status: string; title: string; when: number; days: number[]; place: string; prep: string;
  hostPrep: HostPrep | null; materials: { label: string; url: string }[];
  trip: { venue: string; parking: string; contact: string; equipment: string; arrival: string; done: string[] } | null;
  access: { name: string; text: string }[]; attendUrl: string | null;
};

/** /workshops/crew?t=: a co-trainer's private page for one booking. */
export function CrewPage() {
  const tok = new URLSearchParams(window.location.search).get("t") ?? "";
  const [v, setV] = useState<CrewView | null | "missing">(null);
  useEffect(() => { get<CrewView>("cotrainer-view", { t: tok }).then(setV, () => setV("missing")); }, [tok]);
  if (v === null) return <Frame><p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p></Frame>;
  if (v === "missing") return <Frame><p className="text-[15px] text-muted">{t("This link doesn't work any more. Ask for a new one.")}</p></Frame>;
  const row = (label: string, value: string) => value && <><dt className="font-semibold text-fg">{label}</dt><dd className="whitespace-pre-line text-fg-soft">{value}</dd></>;
  return (
    <Frame>
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{t("Co-trainer")} · {v.org}</p>
          <h1 className="font-display text-3xl font-semibold text-fg">{v.title}</h1>
          <p className="text-[15px] text-muted">{t("Hi")} {v.name}. {t("Everything for the day is on this page. Keep the link private.")}</p>
          {v.status === "cancelled" && <p className="font-semibold text-red-700" role="status">{t("This workshop was cancelled.")}</p>}
        </header>
        <section className={card} aria-labelledby="crew-when">
          <h2 id="crew-when" className="font-display text-xl font-semibold text-fg">{t("When and where")}</h2>
          <dl className="grid gap-x-4 gap-y-1 text-[15px] sm:grid-cols-[8rem_1fr]">
            {row(t("When"), when(v.when))}
            {v.days.map((d, i) => <Fragment key={d}>{row(`${t("Day")} ${i + 2}`, when(d))}</Fragment>)}
            {row(t("Where"), v.place)}
          </dl>
          {v.prep && <p className="whitespace-pre-line text-[15px] text-fg-soft">{v.prep}</p>}
          <button type="button" className={button}
            onClick={() => downloadIcs({ id: `crew-${tok.slice(0, 12)}`, title: v.title, at: v.when, place: v.place, link: window.location.href, detail: v.prep })}>
            {t("Add to calendar")}
          </button>
        </section>
        {v.trip && (
          <section className={card} aria-labelledby="crew-trip">
            <h2 id="crew-trip" className="font-display text-xl font-semibold text-fg">{t("Travel")}</h2>
            <dl className="grid gap-x-4 gap-y-1 text-[15px] sm:grid-cols-[8rem_1fr]">
              {row(t("Venue"), v.trip.venue)}{row(t("Parking"), v.trip.parking)}{row(t("Contact on the day"), v.trip.contact)}
              {row(t("Equipment"), v.trip.equipment)}{row(t("Arrive by"), v.trip.arrival)}
            </dl>
          </section>
        )}
        {v.hostPrep && (
          <section className={card} aria-labelledby="crew-host">
            <h2 id="crew-host" className="font-display text-xl font-semibold text-fg">{t("From the host")}</h2>
            <dl className="grid gap-x-4 gap-y-1 text-[15px] sm:grid-cols-[8rem_1fr]">
              {row(t("Room"), v.hostPrep.room)}{row(t("Screen and Wi-Fi"), v.hostPrep.av)}{row(t("Questions"), v.hostPrep.questions)}
            </dl>
          </section>
        )}
        {v.access.length > 0 && (
          <section className={card} aria-labelledby="crew-access">
            <h2 id="crew-access" className="font-display text-xl font-semibold text-fg">{t("Access needs")}</h2>
            <ul className="space-y-1 text-[15px] text-fg-soft">{v.access.map((a, i) => <li key={i}><span className="font-semibold text-fg">{a.name === "The host" ? t("The host") : a.name}</span>: {a.text}</li>)}</ul>
          </section>
        )}
        {v.materials.length > 0 && (
          <section className={card} aria-labelledby="crew-materials">
            <h2 id="crew-materials" className="font-display text-xl font-semibold text-fg">{t("Slides and handouts")}</h2>
            <ul className="space-y-1.5">{v.materials.map((m) => <li key={m.url}><a href={m.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent hover:underline">{m.label}</a></li>)}</ul>
          </section>
        )}
        {v.attendUrl && <p className="text-sm text-fg-soft">{t("Door sign-in link")}: <a href={v.attendUrl} className="break-all text-accent hover:underline" dir="ltr">{v.attendUrl}</a></p>}
      </div>
    </Frame>
  );
}

function Scale({ value, onPick, label }: { value: number; onPick: (n: number) => void; label: string }) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-fg">{label}</legend>
      <div className="mt-1 flex gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => onPick(n)}
            className={`h-10 w-10 rounded-full border text-sm font-semibold ${value === n ? "border-accent bg-accent text-on-accent" : "border-line text-fg"}`}>{n}</button>
        ))}
      </div>
    </fieldset>
  );
}

/** Before the workshop: how confident people feel, so the trainer can pitch it right. */
function PreSurvey({ id, k, onDone }: { id: string; k: string; onDone: () => void }) {
  const [f, setF] = useState({ level: 0, hope: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.level) { setError(t("Choose a number from 1 to 5.")); return; }
    setBusy(true);
    setError("");
    try { await post("workshop-presurvey", { id, k, ...f }); onDone(); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className={card}>
      <h2 className="font-display text-xl font-semibold text-fg">{t("Two quick questions")}</h2>
      <Scale value={f.level} onPick={(level) => setF({ ...f, level })} label={t("How confident are you with AI tools today? (1 = new to it, 5 = use them daily)")} />
      <label className="block text-sm font-semibold text-fg">{t("What do you hope to get from today?")}<textarea rows={2} maxLength={500} value={f.hope} onChange={(e) => setF({ ...f, hope: e.target.value })} className={field} /></label>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" className={button} disabled={busy}>{busy ? t("Sending…") : t("Send")}</button>
    </form>
  );
}

function FeedbackForm({ id, k, onDone }: { id: string; k: string; onDone: () => void }) {
  const [f, setF] = useState({ rating: 0, level: 0, useful: "", improve: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.rating) { setError(t("Choose a rating from 1 to 5.")); return; }
    setBusy(true);
    setError("");
    try { await post("workshop-feedback", { id, k, ...f }); onDone(); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className={card}>
      <h2 className="font-display text-xl font-semibold text-fg">{t("How was it?")}</h2>
      <Scale value={f.rating} onPick={(rating) => setF({ ...f, rating })} label={t("Rating")} />
      <Scale value={f.level} onPick={(level) => setF({ ...f, level })} label={t("How confident are you with AI tools now? (1 = new to it, 5 = use them daily)")} />
      <label className="block text-sm font-semibold text-fg">{t("What was most useful?")}<textarea rows={2} maxLength={500} value={f.useful} onChange={(e) => setF({ ...f, useful: e.target.value })} className={field} /></label>
      <label className="block text-sm font-semibold text-fg">{t("What could be better?")}<textarea rows={2} maxLength={500} value={f.improve} onChange={(e) => setF({ ...f, improve: e.target.value })} className={field} /></label>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" className={button} disabled={busy}>{busy ? t("Sending…") : t("Send feedback")}</button>
    </form>
  );
}

/** /workshops/attend/<id>?k=: where the QR code leads. */
export function AttendPage({ id }: { id: string }) {
  const k = new URLSearchParams(window.location.search).get("k") ?? "";
  const [view, setView] = useState<DoorView | null | "missing">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = () => get<DoorView>("attend", { id, k }).then(setView, () => setView("missing"));
  useEffect(() => { void load(); }, [id, k]);
  const [access, setAccess] = useState("");
  async function here() {
    setBusy(true);
    setError("");
    try { await post("attend", { id, k, access }); await load(); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }
  if (view === null) return <Frame><p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p></Frame>;
  if (view === "missing") return <Frame><p className="text-[15px] text-muted">{t("This sign-in code doesn't work. Ask the host for the current one.")}</p></Frame>;
  return (
    <Frame>
      <div className="mx-auto max-w-xl space-y-6">
        <header className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{view.org}</p>
          <h1 className="font-display text-3xl font-semibold text-fg">{view.title}</h1>
          <p className="text-[15px] text-muted">{[when(view.when), view.place].filter(Boolean).join(" · ")}</p>
        </header>
        {!view.signedIn ? (
          <InlineSignIn next={`/workshops/attend/${id}?k=${k}`} title={t("Sign in to join")}
            note={t("Enter your email and we'll send you a link. It brings you back here to sign in, get the slides and handouts, and receive your certificate. No password.")}
            sent={t("Check your inbox for a link. It brings you straight back here.")} />
        ) : !view.present ? (
          <div className={card}>
            <p className="text-[15px] text-fg-soft">{t("Let us know you're here. You'll get the slides and handouts, and a certificate afterwards.")}</p>
            <label className="block text-sm text-fg-soft">{t("Anything we can do to make today easier for you? (optional)")}<textarea rows={2} maxLength={500} value={access} onChange={(e) => setAccess(e.target.value)} className={field} /></label>
            <button type="button" className={button} disabled={busy} onClick={() => void here()}>{busy ? t("Signing in…") : t("I'm here")}</button>
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          </div>
        ) : (
          <>
            <p className="flex items-center gap-2 text-[15px] font-semibold text-fg" role="status"><Check size={18} aria-hidden className="text-accent" /> {t("You're signed in. Welcome!")}</p>
            <LiveQuiz id={id} k={k} />
            {view.homework && <Homework id={id} k={k} hw={view.homework} onDone={() => void load()} />}
            {!view.canFeedback && !view.presurveyGiven && <PreSurvey id={id} k={k} onDone={() => void load()} />}
            {view.materials.length > 0 && (
              <section className={card} aria-labelledby="materials">
                <h2 id="materials" className="font-display text-xl font-semibold text-fg">{t("Slides and handouts")}</h2>
                <ul className="space-y-1.5">
                  {view.materials.map((m) => <li key={m.url}><a href={m.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent hover:underline">{m.label}</a></li>)}
                </ul>
              </section>
            )}
            {view.photos && view.photos.length > 0 && (
              <section className={card} aria-labelledby="photos">
                <h2 id="photos" className="font-display text-xl font-semibold text-fg">{t("Photos from the day")}</h2>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {view.photos.map((p) => (
                    <li key={p}><a href={`/api/community?action=workshop-photo&p=${p}`} target="_blank" rel="noopener noreferrer">
                      <img src={`/api/community?action=workshop-photo&p=${p}`} alt={t("A photo from the workshop")} loading="lazy" className="aspect-[4/3] w-full rounded-lg object-cover" />
                    </a></li>
                  ))}
                </ul>
              </section>
            )}
            {view.feedbackGiven ? <p className="text-[15px] text-muted">{t("Thank you for your feedback.")}</p>
              : view.canFeedback ? <FeedbackForm id={id} k={k} onDone={() => void load()} />
              : <p className="text-sm text-fg-faint">{t("After the workshop, come back to this page to tell us how it went.")}</p>}
            <p className="text-sm text-fg-faint">{t("Your certificate will appear in your")} <a href="/workspace" className="font-semibold text-accent hover:underline">{t("community notifications")}</a> {t("after the workshop.")}</p>
          </>
        )}
      </div>
    </Frame>
  );
}

type Quiz = { step: number; total?: number; reveal?: boolean; q?: string | null; options?: string[]; answer?: number | null; mine?: number | null; counts?: number[]; board?: { name: string; score: number }[] };

/** The live quiz on the door page: the trainer moves it on, so it checks every few seconds. */
function LiveQuiz({ id, k }: { id: string; k: string }) {
  const [z, setZ] = useState<Quiz>({ step: -1 });
  const [error, setError] = useState("");
  useEffect(() => {
    let on = true;
    const tick = () => get<Quiz>("live-quiz", { id, k }).then((d) => on && setZ(d), () => {});
    void tick();
    const timer = setInterval(tick, 4000);
    return () => { on = false; clearInterval(timer); };
  }, [id, k]);
  if (z.step < 0 || z.total === undefined) return null;
  async function pick(choice: number) {
    setError("");
    try { await post("live-quiz-answer", { id, k, choice }); setZ({ ...z, mine: choice }); } catch (err) { setError(errText(err)); }
  }
  const board = z.board && z.board.length > 0 && (
    <ol className="space-y-1 text-[15px]">{z.board.map((x, i) => <li key={i} className="flex justify-between"><span>{i + 1}. {x.name}</span><span className="font-semibold">{x.score}</span></li>)}</ol>
  );
  if (z.step >= z.total) return <section className={card} aria-labelledby="quiz"><h2 id="quiz" className="font-display text-xl font-semibold text-fg">{t("Quiz over. Thank you!")}</h2>{board}</section>;
  return (
    <section className={card} aria-labelledby="quiz" aria-live="polite">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{t("Live quiz")} · {z.step + 1}/{z.total}</p>
      <h2 id="quiz" className="font-display text-xl font-semibold text-fg">{z.q}</h2>
      <ul className="space-y-2">
        {(z.options ?? []).map((o, i) => {
          const right = z.reveal && z.answer === i;
          return (
            <li key={i}>
              <button type="button" disabled={z.mine != null || z.reveal} onClick={() => void pick(i)} aria-pressed={z.mine === i}
                className={`flex w-full justify-between rounded-lg border px-3 py-2 text-start text-[15px] ${right ? "border-accent bg-accent/15 font-semibold" : z.mine === i ? "border-accent" : "border-line"}`}>
                <span>{o}</span>{z.reveal && <span>{z.counts?.[i] ?? 0}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {z.mine != null && !z.reveal && <p className="text-sm text-fg-faint">{t("Answer sent. Wait for the reveal.")}</p>}
      {z.reveal && board}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </section>
  );
}

type SurveyInfo = { title: string; org: string; when: number; open: boolean };

/** /workshops/survey/<id>?k=: the pre-workshop survey; no sign-in. */
export function SurveyPage({ id }: { id: string }) {
  const k = new URLSearchParams(window.location.search).get("k") ?? "";
  const [info, setInfo] = useState<SurveyInfo | null | "missing">(null);
  const [f, setF] = useState({ name: "", email: "", level: 0, hope: "", experience: "", access: "", website: "" });
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  useEffect(() => { get<SurveyInfo>("wsurvey", { id, k }).then(setInfo, () => setInfo("missing")); }, [id, k]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.level) { setError(t("Choose a number from 1 to 5.")); return; }
    setState("sending");
    setError("");
    try { await post("wsurvey", { id, k, ...f }); setState("sent"); } catch (err) { setState("idle"); setError(errText(err)); }
  }
  if (info === null) return <Frame><p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p></Frame>;
  if (info === "missing") return <Frame><p className="text-[15px] text-muted">{t("This survey link doesn't work. Ask the host for the current one.")}</p></Frame>;
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });
  const label = "block text-sm font-semibold text-fg";
  return (
    <Frame>
      <div className="mx-auto max-w-xl space-y-6">
        <header className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{info.org}</p>
          <h1 className="font-display text-3xl font-semibold text-fg">{info.title}</h1>
          <p className="text-[15px] text-muted">{when(info.when)}</p>
        </header>
        {state === "sent" ? <p className={`${card} text-[15px] text-fg`} role="status">{t("Thank you. See you on the day!")}</p>
          : !info.open ? <p className={`${card} text-[15px] text-muted`}>{t("The survey has closed: the workshop has started.")}</p>
          : (
            <form onSubmit={submit} className={card}>
              <p className="text-[15px] text-fg-soft">{t("A few questions before the workshop, so the trainer can pitch it right. It takes two minutes.")}</p>
              <label className={label}>{t("Your name")}<input required minLength={2} maxLength={80} autoComplete="name" value={f.name} onChange={set("name")} className={field} /></label>
              <label className={label}>{t("Email (optional)")}<input type="email" dir="ltr" autoComplete="email" value={f.email} onChange={set("email")} className={field} /></label>
              <Scale value={f.level} onPick={(level) => setF({ ...f, level })} label={t("How confident are you with AI tools today? (1 = new to it, 5 = use them daily)")} />
              <label className={label}>{t("What do you hope to get from the workshop?")}<textarea rows={2} maxLength={500} value={f.hope} onChange={set("hope")} className={field} /></label>
              <label className={label}>{t("What have you tried with AI so far?")}<textarea rows={2} maxLength={500} value={f.experience} onChange={set("experience")} className={field} /></label>
              <label className={label}>{t("Anything we can do to make the day easier for you? (optional)")}<textarea rows={2} maxLength={500} value={f.access} onChange={set("access")} className={field} /></label>
              {/* Left empty by people; bots fill it. */}
              <label className="hidden" aria-hidden>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} /></label>
              {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
              <button type="submit" className={button} disabled={state === "sending"}>{state === "sending" ? t("Sending…") : t("Send")}</button>
            </form>
          )}
      </div>
    </Frame>
  );
}
