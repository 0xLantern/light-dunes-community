import { useCallback, useEffect, useState } from "react";
import { button, field, small, useOwner } from "./AdminCourses";

// Owner tools for batch 7 (api/_deals.ts, api/_care.ts; docs/superpowers/specs/2026-12-06-workshops-7-design.md):
// revenue, overdue reminders, promo and sponsor codes, sponsor invoices, bundles, the cancellation policy, terms and
// 30-day follow-ups; and per booking, the live quiz, the travel checklist and access needs.

type Code = { code: string; kind: "promo" | "sponsor"; percent?: number; amount?: number; expires: string; limit: number; used: number; sponsor?: { name: string; email: string } };
type Overdue = { id: string; org: string; email: string; number: number; due: string; currency: string; balance: number; days: number; reminders: number; last: number | null };
type Revenue = {
  months: { month: string; invoiced: number; received: number; outstanding: number; costs: number }[]; aging: { notDue: number; d30: number; d60: number; over60: number };
  workshops?: { id: string; org: string; title: string; when: number; currency: string; income: number; costs: number; profit: number }[];
};
type Addon = { id: string; name: string; price: number };
type PriceTier = { upTo: number; price: number };
type Audit = { at: number; who: "owner" | "host"; action: string; ref: string; detail: string };
type SponsorInvoice = { number: number; code: string; sponsor: { name: string; email: string }; date: string; due: string; currency: string; items: { label: string; amount: number }[]; status: "sent" | "paid" };
type Bundle = { id: string; name: string; email: string; org: string; size: number; price: number; currency: string; paid: boolean; used: { id: string; org: string; title: string; when: number | null }[] };
type Followup = { id: string; org: string; title: string; when: number; people: number; course: string | null };
type Tier = { days: number; percent: number };
type ReqLite = { id: string; org: string; status: string; booking?: { title: string; when: number } };

const n2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sum = (items: { amount: number }[]) => items.reduce((n, x) => n + x.amount, 0);
const blankCode = { code: "", kind: "promo" as "promo" | "sponsor", percent: "", amount: "", expires: "", limit: "", sponsorName: "", sponsorEmail: "", sponsorLang: "" };
const blankBundle = { id: "", name: "", email: "", org: "", size: "3", price: "", currency: "", paid: false };

export function DealsAdmin({ secret }: { secret: string }) {
  const { read, send } = useOwner(secret);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [rev, setRev] = useState<Revenue | null>(null);
  const [late, setLate] = useState<Overdue[]>([]);
  const [codes, setCodes] = useState<Code[]>([]);
  const [c, setC] = useState(blankCode);
  const [spInv, setSpInv] = useState<SponsorInvoice[]>([]);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [bf, setBf] = useState(blankBundle);
  const [reqs, setReqs] = useState<ReqLite[]>([]);
  const [attach, setAttach] = useState<Record<string, string>>({});
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [terms, setTerms] = useState("");
  const [follow, setFollow] = useState<Followup[]>([]);
  const [deposit, setDeposit] = useState("0");
  const [addons, setAddons] = useState<{ id?: string; name: string; price: string }[]>([]);
  const [prices, setPrices] = useState<{ upTo: string; price: string }[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const load = useCallback(() => {
    void read<{ percent: number }>("deposit-settings").then((d) => d && setDeposit(String(d.percent)));
    void read<{ items: Addon[] }>("addons").then((d) => d && setAddons(d.items.map((a) => ({ id: a.id, name: a.name, price: String(a.price) }))));
    void read<{ tiers: PriceTier[] }>("prices").then((d) => d && setPrices(d.tiers.map((x) => ({ upTo: String(x.upTo), price: String(x.price) }))));
    void read<{ items: Audit[] }>("audit").then((d) => d && setAudit(d.items));
    void read<Revenue>("revenue").then(setRev);
    void read<{ items: Overdue[] }>("invoices-overdue").then((d) => d && setLate(d.items));
    void read<{ items: Code[] }>("codes").then((d) => d && setCodes(d.items));
    void read<{ items: SponsorInvoice[] }>("sponsor-invoices").then((d) => d && setSpInv(d.items));
    void read<{ items: Bundle[] }>("bundles").then((d) => d && setBundles(d.items));
    void read<{ items: ReqLite[] }>("workshop-requests").then((d) => d && setReqs(d.items.filter((r) => r.booking)));
    void read<{ tiers: Tier[] }>("cancel-policy").then((d) => d && setTiers(d.tiers));
    void read<{ text: string }>("terms").then((d) => d && setTerms(d.text));
    void read<{ items: Followup[] }>("followups").then((d) => d && setFollow(d.items));
  }, [read]);
  useEffect(() => { if (open) load(); }, [open, load]);
  async function done(action: string, body: unknown, ok: string) {
    const r = await send(action, body);
    setMsg(r.ok ? ok : r.error ?? "That didn't work.");
    if (r.ok) load();
    return r.ok;
  }
  const ask = (q: string) => window.confirm(q);
  const h = "font-semibold text-fg";
  const off = (x: Code) => (x.kind === "sponsor" ? `covers up to ${n2(x.amount ?? 0)} · ${x.sponsor?.name}` : x.percent ? `${x.percent}% off` : `${n2(x.amount ?? 0)} off`);
  const bundleBody = (b: typeof bf) => ({ ...b, size: Number(b.size), price: Number(b.price) });
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer font-display text-xl font-semibold text-fg">Money: revenue, overdue, codes, bundles, terms and follow-ups</summary>
        <div className="mt-3 space-y-6 text-sm">
          {msg && <p role="status" className="text-accent">{msg}</p>}

          {rev && (
            <div className="space-y-2">
              <p className={h}>Revenue (last 12 months, by invoice date)</p>
              <table className="w-full text-left">
                <thead className="text-fg-faint"><tr><th className="py-1">Month</th><th className="text-end">Invoiced</th><th className="text-end">Received</th><th className="text-end">Outstanding</th><th className="text-end">Costs</th></tr></thead>
                <tbody>{rev.months.filter((m) => m.invoiced || m.received).map((m) => (
                  <tr key={m.month} className="border-t border-line"><td className="py-1">{m.month}</td><td className="text-end">{n2(m.invoiced)}</td><td className="text-end">{n2(m.received)}</td><td className="text-end">{n2(m.outstanding)}</td><td className="text-end">{n2(m.costs)}</td></tr>
                ))}</tbody>
              </table>
              {rev.months.every((m) => !m.invoiced && !m.received) && <p className="text-fg-soft">No invoices sent in the last 12 months.</p>}
              {!!rev.workshops?.length && (
                <table className="w-full text-left">
                  <thead className="text-fg-faint"><tr><th className="py-1">Workshop</th><th className="text-end">Income</th><th className="text-end">Costs</th><th className="text-end">Profit</th></tr></thead>
                  <tbody>{rev.workshops.map((w) => (
                    <tr key={w.id} className="border-t border-line"><td className="py-1">{w.org} · {w.title} · {new Date(w.when).toLocaleDateString()}</td><td className="text-end">{n2(w.income)}</td><td className="text-end">{n2(w.costs)}</td><td className={`text-end font-semibold ${w.profit < 0 ? "text-red-600" : ""}`}>{w.currency} {n2(w.profit)}</td></tr>
                  ))}</tbody>
                </table>
              )}
              <p className="text-fg-soft">Unpaid: not yet due {n2(rev.aging.notDue)} · 1–30 days late {n2(rev.aging.d30)} · 31–60 {n2(rev.aging.d60)} · over 60 {n2(rev.aging.over60)}</p>
            </div>
          )}

          <div className="space-y-2">
            <p className={h}>Overdue invoices</p>
            <ul className="space-y-1">{late.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 text-fg-soft">
                <span><strong className="text-fg">{x.org}</strong> · invoice {x.number} · {x.currency} {n2(x.balance)} · due {x.due} ({x.days} days late){x.reminders ? ` · ${x.reminders} reminder${x.reminders === 1 ? "" : "s"} sent, last ${new Date(x.last!).toLocaleDateString()}` : ""}</span>
                <button type="button" className={small} onClick={() => { if (ask(`Email ${x.email} a reminder for invoice ${x.number} (${x.currency} ${n2(x.balance)})?`)) void done("invoice-remind", { id: x.id }, `Reminder sent to ${x.email}.`); }}>Send reminder</button>
              </li>
            ))}{!late.length && <li className="text-fg-soft">Nothing overdue.</li>}</ul>
          </div>

          <div className="space-y-2">
            <p className={h}>Promo and sponsor codes</p>
            <ul className="space-y-1">{codes.map((x) => (
              <li key={x.code} className="flex flex-wrap items-center gap-2 text-fg-soft">
                <span><strong className="text-fg">{x.code}</strong> · {off(x)} · used {x.used}{x.limit ? ` of ${x.limit}` : ""}{x.expires ? ` · until ${x.expires}` : ""}</span>
                {x.kind === "sponsor" && <button type="button" className={small} onClick={() => { if (ask(`Make an invoice for ${x.sponsor?.name} for the workshops not yet billed, and email it to ${x.sponsor?.email}?`)) void done("sponsor-bill", { code: x.code }, `Invoice sent to ${x.sponsor?.email}.`); }}>Bill sponsor</button>}
                <button type="button" className="text-red-600 hover:underline" onClick={() => { if (ask(`Delete code ${x.code}? Bookings that used it keep their discount.`)) void done("code-delete", { code: x.code }, "Code deleted."); }}>Delete</button>
              </li>
            ))}{!codes.length && <li className="text-fg-soft">No codes yet.</li>}</ul>
            <form className="grid gap-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void done("code-save", { ...c, percent: Number(c.percent), amount: Number(c.amount), limit: Number(c.limit) }, `Code ${c.code.toUpperCase()} saved.`).then((ok) => ok && setC(blankCode)); }}>
              <input aria-label="Code" required placeholder="SAVE10" maxLength={20} value={c.code} onChange={(e) => setC({ ...c, code: e.target.value.toUpperCase() })} className={field} />
              <select aria-label="Kind" value={c.kind} onChange={(e) => setC({ ...c, kind: e.target.value as "promo" | "sponsor" })} className={field}><option value="promo">Promo</option><option value="sponsor">Sponsor</option></select>
              {c.kind === "promo" && <input aria-label="Percent off" type="number" min={0} max={100} placeholder="% off" value={c.percent} onChange={(e) => setC({ ...c, percent: e.target.value })} className={field} />}
              <input aria-label={c.kind === "promo" ? "Amount off" : "Most it covers per booking"} type="number" min={0} step="0.01" placeholder={c.kind === "promo" ? "or amount off" : "covers up to"} value={c.amount} onChange={(e) => setC({ ...c, amount: e.target.value })} className={field} />
              <label className="text-fg-soft">Last day<input type="date" value={c.expires} onChange={(e) => setC({ ...c, expires: e.target.value })} className={field} /></label>
              <label className="text-fg-soft">Use limit (0 = none)<input type="number" min={0} value={c.limit} onChange={(e) => setC({ ...c, limit: e.target.value })} className={field} /></label>
              {c.kind === "sponsor" && <>
                <input aria-label="Sponsor name" required placeholder="Sponsor name" maxLength={100} value={c.sponsorName} onChange={(e) => setC({ ...c, sponsorName: e.target.value })} className={field} />
                <input aria-label="Sponsor email" required type="email" placeholder="Sponsor email" value={c.sponsorEmail} onChange={(e) => setC({ ...c, sponsorEmail: e.target.value })} className={field} />
                <label className="flex items-center gap-2 text-fg"><input type="checkbox" checked={c.sponsorLang === "ar"} onChange={(e) => setC({ ...c, sponsorLang: e.target.checked ? "ar" : "" })} /> Invoice emails in Arabic</label>
              </>}
              <div className="sm:col-span-4"><button type="submit" className={button}>Save code</button></div>
            </form>
            {spInv.length > 0 && (
              <ul className="space-y-1">{spInv.map((s) => (
                <li key={s.number} className="flex flex-wrap items-center gap-2 text-fg-soft">
                  <span>Sponsor invoice {s.number} · {s.sponsor.name} · {s.currency} {n2(sum(s.items))} · due {s.due} · {s.status}</span>
                  {s.status !== "paid" && <button type="button" className={small} onClick={() => void done("sponsor-invoice-paid", { number: s.number }, `Invoice ${s.number} marked paid.`)}>Mark paid</button>}
                </li>
              ))}</ul>
            )}
          </div>

          <div className="space-y-2">
            <p className={h}>Bundles</p>
            <ul className="space-y-2">{bundles.map((b) => (
              <li key={b.id} className="space-y-1 rounded-lg border border-line p-2 text-fg-soft">
                <p><strong className="text-fg">{b.name}</strong> · {b.org || b.email} · {b.used.length} of {b.size} used · {b.currency} {n2(b.price)} · {b.paid ? "paid" : "not paid"}
                  {" "}<button type="button" className={small} onClick={() => setBf({ id: b.id, name: b.name, email: b.email, org: b.org, size: String(b.size), price: String(b.price), currency: b.currency, paid: b.paid })}>Edit</button></p>
                <ul>{b.used.map((u) => <li key={u.id}>{u.org}: {u.title || "workshop"}{u.when ? `, ${new Date(u.when).toLocaleDateString()}` : ""} <button type="button" aria-label={`Take ${u.org} off the bundle`} className="text-red-600" onClick={() => void done("bundle-use", { bundle: b.id, id: u.id, undo: true }, "Taken off the bundle.")}>×</button></li>)}</ul>
                {b.used.length < b.size && (
                  <div className="flex gap-2">
                    <select aria-label="Workshop to count against this bundle" value={attach[b.id] ?? ""} onChange={(e) => setAttach({ ...attach, [b.id]: e.target.value })} className={field}>
                      <option value="">Count a booked workshop…</option>
                      {reqs.filter((r) => !b.used.some((u) => u.id === r.id)).map((r) => <option key={r.id} value={r.id}>{r.org}: {r.booking!.title}, {new Date(r.booking!.when).toLocaleDateString()}</option>)}
                    </select>
                    <button type="button" className={small} disabled={!attach[b.id]} onClick={() => void done("bundle-use", { bundle: b.id, id: attach[b.id] }, "Counted against the bundle.")}>Add</button>
                  </div>
                )}
              </li>
            ))}{!bundles.length && <li className="text-fg-soft">No bundles yet.</li>}</ul>
            <form className="grid gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void done("bundle-save", bundleBody(bf), "Bundle saved.").then((ok) => ok && setBf(blankBundle)); }}>
              <input aria-label="Bundle name" required placeholder="3 workshops" maxLength={80} value={bf.name} onChange={(e) => setBf({ ...bf, name: e.target.value })} className={field} />
              <input aria-label="Host email" required type="email" placeholder="Host email" value={bf.email} onChange={(e) => setBf({ ...bf, email: e.target.value })} className={field} />
              <input aria-label="Organisation" placeholder="Organisation" maxLength={120} value={bf.org} onChange={(e) => setBf({ ...bf, org: e.target.value })} className={field} />
              <label className="text-fg-soft">Workshops<input type="number" min={1} max={50} value={bf.size} onChange={(e) => setBf({ ...bf, size: e.target.value })} className={field} /></label>
              <label className="text-fg-soft">Price<input type="number" min={0} step="0.01" value={bf.price} onChange={(e) => setBf({ ...bf, price: e.target.value })} className={field} /></label>
              <label className="flex items-center gap-2 self-end text-fg"><input type="checkbox" checked={bf.paid} onChange={(e) => setBf({ ...bf, paid: e.target.checked })} /> Paid</label>
              <div className="flex gap-3 sm:col-span-3"><button type="submit" className={button}>{bf.id ? "Save bundle" : "Add bundle"}</button>{bf.id && <button type="button" className={small} onClick={() => setBf(blankBundle)}>Cancel</button>}</div>
            </form>
          </div>

          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void done("deposit-settings-save", { percent: Number(deposit) }, Number(deposit) ? `Deposit set to ${deposit}%. Hosts see it until it's paid.` : "No deposit."); }}>
            <label className="text-fg-soft"><span className={`${h} block`}>Deposit to confirm a booking (%)</span><input type="number" min={0} max={100} value={deposit} onChange={(e) => setDeposit(e.target.value)} className="w-24 rounded-lg border border-line bg-canvas px-2 py-1" /></label>
            <button type="submit" className={small}>Save deposit</button>
            <span className="text-fg-faint">Put the deposit's payment link (e.g. Ziina) on each invoice.</span>
          </form>

          <div className="space-y-2">
            <p className={h}>Add-ons</p>
            <p className="text-fg-soft">Offer them on a proposal; the host ticks what they want and each one becomes an invoice line.</p>
            {addons.map((a, i) => (
              <div key={a.id ?? `new${i}`} className="flex items-center gap-2">
                <input aria-label="Add-on name" maxLength={80} placeholder="Extra hour" value={a.name} onChange={(e) => setAddons(addons.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} className={field} />
                <input aria-label="Price" type="number" min={0} step="0.01" value={a.price} onChange={(e) => setAddons(addons.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)))} className="w-28 rounded-lg border border-line bg-canvas px-2 py-1" />
                <button type="button" aria-label={`Remove ${a.name || "this add-on"}`} className="text-red-600" onClick={() => setAddons(addons.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <div className="flex gap-3">
              <button type="button" className={small} onClick={() => setAddons([...addons, { name: "", price: "" }])}>Add an add-on</button>
              <button type="button" className={small} onClick={() => void done("addons-save", { items: addons.map((a) => ({ ...a, price: Number(a.price) })) }, "Add-ons saved.")}>Save add-ons</button>
            </div>
          </div>

          <div className="space-y-2">
            <p className={h}>Price by group size</p>
            <p className="text-fg-soft">The proposal editor fills the price from these.</p>
            {prices.map((x, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-fg-soft">Up to</span>
                <input aria-label="Up to people" type="number" min={1} value={x.upTo} onChange={(e) => setPrices(prices.map((y, j) => (j === i ? { ...y, upTo: e.target.value } : y)))} className="w-20 rounded-lg border border-line bg-canvas px-2 py-1" />
                <span className="text-fg-soft">people:</span>
                <input aria-label="Price" type="number" min={0} step="0.01" value={x.price} onChange={(e) => setPrices(prices.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)))} className="w-28 rounded-lg border border-line bg-canvas px-2 py-1" />
                <button type="button" aria-label="Remove this price" className="text-red-600" onClick={() => setPrices(prices.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <div className="flex gap-3">
              <button type="button" className={small} onClick={() => setPrices([...prices, { upTo: "", price: "" }])}>Add a size</button>
              <button type="button" className={small} onClick={() => void done("prices-save", { tiers: prices.map((x) => ({ upTo: Number(x.upTo), price: Number(x.price) })) }, "Prices saved.")}>Save prices</button>
            </div>
          </div>

          <div className="space-y-2">
            <p className={h}>Open dates on a partner's site</p>
            <p className="text-fg-soft">Paste this where the open dates should show. Each date opens the request form in a new tab.</p>
            <input readOnly aria-label="Embed code" onFocus={(e) => e.target.select()} className={field}
              value={`<iframe src="${window.location.origin}/embed/dates" title="Open workshop dates" style="width:100%;height:360px;border:0"></iframe>`} />
          </div>

          <div className="space-y-2">
            <p className={h}>Cancellation policy</p>
            <p className="text-fg-soft">The fee when a host cancels with at least this many days to go. Hosts see it on their page.</p>
            {tiers.map((x, i) => (
              <div key={i} className="flex items-center gap-2">
                <input aria-label="Days before" type="number" min={0} max={365} value={x.days} onChange={(e) => setTiers(tiers.map((y, j) => (j === i ? { ...y, days: Number(e.target.value) } : y)))} className="w-24 rounded-lg border border-line bg-canvas px-2 py-1" />
                <span className="text-fg-soft">or more days before:</span>
                <input aria-label="Percent fee" type="number" min={0} max={100} value={x.percent} onChange={(e) => setTiers(tiers.map((y, j) => (j === i ? { ...y, percent: Number(e.target.value) } : y)))} className="w-20 rounded-lg border border-line bg-canvas px-2 py-1" />
                <span className="text-fg-soft">% fee</span>
                <button type="button" aria-label="Remove this rule" className="text-red-600" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <div className="flex gap-3">
              <button type="button" className={small} onClick={() => setTiers([...tiers, { days: 0, percent: 100 }])}>Add a rule</button>
              <button type="button" className={small} onClick={() => void done("cancel-policy-save", { tiers }, "Cancellation policy saved.")}>Save policy</button>
            </div>
          </div>

          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void done("terms-save", { text: terms }, terms.trim() ? "Terms saved. Hosts accept them with the proposal." : "Terms removed."); }}>
            <p className={h}>Host terms</p>
            <textarea aria-label="Terms" rows={5} maxLength={5000} placeholder="Payment terms, what's included, photos, cancellations…" value={terms} onChange={(e) => setTerms(e.target.value)} className={field} />
            <button type="submit" className={small}>Save terms</button>
          </form>

          <div className="space-y-2">
            <p className={h}>30-day follow-ups</p>
            <ul className="space-y-1">{follow.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 text-fg-soft">
                <span><strong className="text-fg">{x.org}</strong> · {x.title} · {new Date(x.when).toLocaleDateString()} · {x.people} people{x.course ? ` · links ${x.course}` : ""}</span>
                <button type="button" className={small} onClick={() => { if (ask(`Email ${x.people} people from ${x.org} a follow-up with lesson links? It goes out once.`)) void done("followup-send", { id: x.id }, "Follow-up sent."); }}>Send follow-up</button>
              </li>
            ))}{!follow.length && <li className="text-fg-soft">No workshops are due a follow-up.</li>}</ul>
          </div>

          <details className="space-y-2">
            <summary className={`${h} cursor-pointer`}>Money log (newest {audit.length})</summary>
            <ul className="mt-2 max-h-80 space-y-0.5 overflow-y-auto text-fg-soft">{audit.map((x, i) => (
              <li key={i}><span className="text-fg-faint">{new Date(x.at).toLocaleString()}</span> · {x.who} · <strong className="text-fg">{x.action}</strong>{x.ref && ` · ${x.ref}`}{x.detail && ` · ${x.detail}`}</li>
            ))}{!audit.length && <li>Nothing yet.</li>}</ul>
          </details>
        </div>
      </details>
    </section>
  );
}

const TRIP = [["venue", "Venue address checked"], ["parking", "Parking sorted"], ["contact", "Host's phone saved"], ["laptop", "Laptop and charger"], ["adapter", "HDMI / USB-C adapter"], ["clicker", "Clicker"], ["sheet", "Sign-in sheet printed"], ["qr", "Door QR code printed"]] as const;
type Trip = { venue: string; parking: string; contact: string; equipment: string; arrival: string; done: string[] };
type QuizAdmin = { questions: { q: string; options: string[]; answer: number }[]; step: number; reveal: boolean; counts: number[]; board: { name: string; score: number }[]; answered: number };

/** One question per line: Question | answer | *right answer | answer */
const parseQuiz = (text: string) => text.split("\n").map((l) => l.split("|").map((s) => s.trim())).filter((p) => p.length >= 3 && p[0])
  .map(([q, ...opts]) => ({ q, options: opts.map((o) => o.replace(/^\*/, "").trim()), answer: Math.max(0, opts.findIndex((o) => o.startsWith("*"))) }));
const quizText = (qs: QuizAdmin["questions"]) => qs.map((x) => [x.q, ...x.options.map((o, i) => (i === x.answer ? `*${o}` : o))].join(" | ")).join("\n");

/** Inside a booked request: access needs, the travel checklist and the live quiz. */
export function DayTools({ r, secret, access, experiences }: {
  r: { id: string; trip?: Trip; booking?: { when: number }; course?: string }; secret: string; access: { name: string; text: string }[]; experiences: string[];
}) {
  const { read, send } = useOwner(secret);
  const [trip, setTrip] = useState<Trip>(r.trip ?? { venue: "", parking: "", contact: "", equipment: "", arrival: "", done: [] });
  const [msg, setMsg] = useState("");
  const [z, setZ] = useState<QuizAdmin | null>(null);
  const [text, setText] = useState("");
  const loadQuiz = useCallback(() => read<QuizAdmin>(`live-quiz-admin&id=${r.id}`).then((d) => { if (d) { setZ(d); setText((t) => t || quizText(d.questions)); } }), [r.id, read]);
  useEffect(() => { void loadQuiz(); }, [loadQuiz]);
  // While a question is showing, keep the counts fresh for the screen.
  const live = !!z && z.step >= 0 && z.step < z.questions.length;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void loadQuiz(), 3000);
    return () => clearInterval(timer);
  }, [live, loadQuiz]);
  async function saveTrip(next: Trip) {
    setTrip(next);
    const res = await send("trip-save", { id: r.id, ...next });
    setMsg(res.ok ? "Checklist saved." : res.error ?? "That didn't work.");
  }
  async function step(s: number, reveal = false) {
    const res = await send("live-quiz-step", { id: r.id, step: s, reveal });
    if (!res.ok) setMsg(res.error ?? "That didn't work.");
    void loadQuiz();
  }
  async function saveQuiz() {
    if (z && z.step >= 0 && !window.confirm("Saving starts the quiz again from the beginning, and clears the answers so far. Save?")) return;
    const res = await send("live-quiz-save", { id: r.id, questions: parseQuiz(text) });
    setMsg(res.ok ? "Quiz saved. Press Start when you're ready." : res.error ?? "That didn't work.");
    void loadQuiz();
  }
  const tf = (k: keyof Omit<Trip, "done">, label: string) => (
    <label className="block text-sm font-semibold text-fg">{label}<input value={trip[k]} maxLength={k === "equipment" ? 500 : 300} onChange={(e) => setTrip({ ...trip, [k]: e.target.value })} className={field} /></label>
  );
  const cur = z && z.step >= 0 && z.step < z.questions.length ? z.questions[z.step] : null;
  return (
    <div className="space-y-3">
      {access.length > 0 && (
        <div className="space-y-1">
          <p className="font-semibold text-fg">Access needs</p>
          <ul className="text-fg-soft">{access.map((a, i) => <li key={i}>{a.name}: {a.text}</li>)}</ul>
        </div>
      )}
      {experiences.length > 0 && (
        <div className="space-y-1">
          <p className="font-semibold text-fg">What people have tried (survey)</p>
          <ul className="text-fg-soft">{experiences.map((x, i) => <li key={i}>“{x}”</li>)}</ul>
        </div>
      )}
      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer font-semibold text-accent">Travel checklist · {trip.done.length}/{TRIP.length}</summary>
        <div className="mt-2 space-y-2">
          <ul className="space-y-1">{TRIP.map(([k, label]) => (
            <li key={k}><label className="flex items-center gap-2 text-[15px] text-fg"><input type="checkbox" className="h-5 w-5" checked={trip.done.includes(k)}
              onChange={(e) => void saveTrip({ ...trip, done: e.target.checked ? [...trip.done, k] : trip.done.filter((x) => x !== k) })} /> {label}</label></li>
          ))}</ul>
          <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void saveTrip(trip); }}>
            {tf("venue", "Venue address")}{tf("parking", "Parking")}{tf("contact", "Contact on the day")}{tf("arrival", "Arrive by")}
            <div className="sm:col-span-2">{tf("equipment", "Equipment to bring")}</div>
            <div><button type="submit" className={small}>Save details</button></div>
          </form>
        </div>
      </details>
      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer font-semibold text-accent">Live quiz{z?.questions.length ? ` · ${z.questions.length} questions` : ""}</summary>
        <div className="mt-2 space-y-2">
          <p className="text-fg-soft">One question per line: <code>Question | answer | *right answer | answer</code>. People who signed in at the door answer on their phones.</p>
          <textarea aria-label="Quiz questions" rows={4} value={text} onChange={(e) => setText(e.target.value)} className={field} />
          <div className="flex flex-wrap gap-3">
            <button type="button" className={small} onClick={() => void saveQuiz()}>Save quiz</button>
            {r.course && <>
              <button type="button" className={small} onClick={() => void read<{ questions: QuizAdmin["questions"] }>(`quiz-template&course=${r.course}`).then((d) => { if (d?.questions.length) setText(quizText(d.questions)); setMsg(d?.questions.length ? "Template loaded. Save the quiz to use it." : "No template for this course yet."); })}>Load course template</button>
              <button type="button" className={small} onClick={() => void send("quiz-template-save", { course: r.course, questions: parseQuiz(text) }).then((res) => setMsg(res.ok ? "Saved as this course's template." : res.error ?? "That didn't work."))}>Save as course template</button>
            </>}
          </div>
          {z && z.questions.length > 0 && (
            <div className="space-y-2 rounded-lg bg-panel p-3">
              {z.step < 0 && <button type="button" className={button} onClick={() => void step(0)}>Start the quiz</button>}
              {cur && (
                <>
                  <p className="font-display text-lg font-semibold text-fg">{z.step + 1}. {cur.q}</p>
                  <ul>{cur.options.map((o, i) => <li key={i} className={z.reveal && i === cur.answer ? "font-semibold text-accent" : "text-fg-soft"}>{o}{z.reveal ? `: ${z.counts[i] ?? 0}` : ""}</li>)}</ul>
                  <p className="text-fg-faint">{z.answered} answered</p>
                  <div className="flex flex-wrap gap-3">
                    {!z.reveal && <button type="button" className={button} onClick={() => void step(z.step, true)}>Reveal</button>}
                    {z.reveal && <button type="button" className={button} onClick={() => void step(z.step + 1)}>{z.step + 1 < z.questions.length ? "Next question" : "Finish"}</button>}
                    <button type="button" className={small} onClick={() => void step(z.questions.length)}>End now</button>
                  </div>
                </>
              )}
              {z.step >= z.questions.length && <p className="font-semibold text-fg">Quiz over.</p>}
              {z.board.length > 0 && <ol className="space-y-0.5 text-fg">{z.board.map((x, i) => <li key={i}>{i + 1}. {x.name}: {x.score}</li>)}</ol>}
            </div>
          )}
        </div>
      </details>
      {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
    </div>
  );
}

type Credit = { number: number; date: string; amount: number; reason: string };
type HwItem = { email: string; name: string; answer: string; at: number; reviewed?: number; note?: string };
type BookingLite = {
  id: string; invoice?: { currency: string; items: { amount: number }[] }; credits?: Credit[]; costs?: { label: string; amount: number }[];
  cotrainer?: { name: string; email: string; token: string }; homework?: { text: string; at: number };
};

/** Inside a booked request (batch 8): credit notes, costs, a co-trainer and homework. */
export function BookingExtras({ r, secret, onChange }: { r: BookingLite; secret: string; onChange: () => void }) {
  const { read, send } = useOwner(secret);
  const [msg, setMsg] = useState("");
  const [cn, setCn] = useState({ amount: "", reason: "" });
  const [costs, setCosts] = useState((r.costs ?? []).map((x) => ({ label: x.label, amount: String(x.amount) })));
  const [co, setCo] = useState({ name: r.cotrainer?.name ?? "", email: r.cotrainer?.email ?? "" });
  const [hw, setHw] = useState(r.homework?.text ?? "");
  const [answers, setAnswers] = useState<HwItem[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const loadHw = useCallback(() => { if (r.homework) void read<{ items: HwItem[] }>(`homework-list&id=${r.id}`).then((d) => d && setAnswers(d.items)); }, [r.id, r.homework, read]);
  useEffect(loadHw, [loadHw]);
  async function act(action: string, body: Record<string, unknown>, ok: string) {
    const res = await send(action, { id: r.id, ...body });
    setMsg(res.ok ? ok : res.error ?? "That didn't work.");
    if (res.ok) onChange();
    return res;
  }
  const cur = r.invoice?.currency ?? "";
  const crewUrl = r.cotrainer ? `${window.location.origin}/workshops/crew?t=${r.cotrainer.token}` : "";
  return (
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer font-semibold text-accent">Credit notes, costs, co-trainer and homework</summary>
      <div className="mt-2 space-y-4">
        {r.invoice && (
          <div className="space-y-1">
            <p className="font-semibold text-fg">Credit notes</p>
            <ul className="text-fg-soft">{(r.credits ?? []).map((c) => <li key={c.number}>Credit note {c.number} · {c.date} · {cur} {n2(c.amount)} · {c.reason}</li>)}</ul>
            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (window.confirm(`Give a credit note of ${cur} ${cn.amount}? It shows on the host's page.`)) void act("credit-note", { amount: Number(cn.amount), reason: cn.reason }, "Credit note added.").then((res) => res.ok && setCn({ amount: "", reason: "" })); }}>
              <input aria-label="Credit amount" required type="number" min={0.01} step="0.01" placeholder="Amount" value={cn.amount} onChange={(e) => setCn({ ...cn, amount: e.target.value })} className="w-28 rounded-lg border border-line bg-canvas px-2 py-1" />
              <input aria-label="Reason" required minLength={2} maxLength={200} placeholder="Reason" value={cn.reason} onChange={(e) => setCn({ ...cn, reason: e.target.value })} className={`${field} min-w-40 flex-1`} />
              <button type="submit" className={small}>Add credit note</button>
            </form>
          </div>
        )}
        <div className="space-y-1">
          <p className="font-semibold text-fg">Costs{costs.length > 0 && <span className="font-normal text-fg-faint"> · {n2(costs.reduce((n, x) => n + (Number(x.amount) || 0), 0))}</span>}</p>
          {costs.map((x, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label="Cost" maxLength={120} placeholder="Taxi" value={x.label} onChange={(e) => setCosts(costs.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} className={`${field} flex-1`} />
              <input aria-label="Amount" type="number" min={0} step="0.01" value={x.amount} onChange={(e) => setCosts(costs.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} className="w-28 rounded-lg border border-line bg-canvas px-2 py-1" />
              <button type="button" aria-label="Remove this cost" className="text-red-600" onClick={() => setCosts(costs.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div className="flex gap-3">
            <button type="button" className={small} onClick={() => setCosts([...costs, { label: "", amount: "" }])}>Add a cost</button>
            <button type="button" className={small} onClick={() => void act("costs-save", { items: costs.map((x) => ({ label: x.label, amount: Number(x.amount) })) }, "Costs saved.")}>Save costs</button>
          </div>
        </div>
        <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); void act("cotrainer-save", co, co.name.trim() ? "Co-trainer saved." : "Co-trainer removed. Their link no longer works."); }}>
          <p className="font-semibold text-fg">Co-trainer</p>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Co-trainer name" maxLength={80} placeholder="Name (empty to remove)" value={co.name} onChange={(e) => setCo({ ...co, name: e.target.value })} className={`${field} flex-1`} />
            <input aria-label="Co-trainer email" type="email" placeholder="Email" value={co.email} onChange={(e) => setCo({ ...co, email: e.target.value })} className={`${field} flex-1`} />
            <button type="submit" className={small}>Save</button>
            {r.cotrainer && <button type="button" className={small} onClick={() => { if (window.confirm(`Email ${r.cotrainer!.email} their private page link?`)) void act("cotrainer-email", {}, `Link emailed to ${r.cotrainer!.email}.`); }}>Email the link</button>}
          </div>
          {crewUrl && <input readOnly aria-label="Co-trainer page" value={crewUrl} onFocus={(e) => e.target.select()} className={field} />}
        </form>
        <div className="space-y-1">
          <p className="font-semibold text-fg">Homework</p>
          <textarea aria-label="Homework" rows={2} maxLength={1000} placeholder="One task people do after the workshop (empty to remove)" value={hw} onChange={(e) => setHw(e.target.value)} className={field} />
          <button type="button" className={small} onClick={() => void act("homework-save", { text: hw }, hw.trim() ? "Homework saved. People see it on the door page once the workshop starts." : "Homework removed.").then(loadHw)}>Save homework</button>
          {answers.length > 0 && <ul className="space-y-2">{answers.map((a) => (
            <li key={a.email} className="space-y-1 rounded-lg border border-line p-2">
              <p className="text-fg"><strong>{a.name}</strong> · {new Date(a.at).toLocaleDateString()}{a.reviewed ? " · reviewed" : ""}</p>
              <p className="whitespace-pre-line text-fg-soft">{a.answer}</p>
              {a.reviewed ? a.note && <p className="text-fg-faint">Your note: {a.note}</p> : (
                <div className="flex gap-2">
                  <input aria-label={`Note to ${a.name}`} maxLength={1000} placeholder="A short note back" value={notes[a.email] ?? ""} onChange={(e) => setNotes({ ...notes, [a.email]: e.target.value })} className={`${field} flex-1`} />
                  <button type="button" className={small} disabled={!(notes[a.email] ?? "").trim()} onClick={() => { if (window.confirm(`Email ${a.name} your note?`)) void act("homework-review", { email: a.email, note: notes[a.email] }, `Note emailed to ${a.name}.`).then(loadHw); }}>Send note</button>
                </div>
              )}
            </li>
          ))}</ul>}
        </div>
        {msg && <p className="text-sm text-fg" role="status">{msg}</p>}
      </div>
    </details>
  );
}
