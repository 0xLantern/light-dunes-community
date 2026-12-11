import { useState, type FormEvent } from "react";
import { FileText, Plus, Printer, Trash2 } from "lucide-react";
import { newId, saveLabel, useDesk } from "./useDesk";
import { invoiceHours, invoiceTotal, lineTotal, money, unbilled, type ClientBook, type Invoice } from "./clients-model";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const button = "inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110 disabled:opacity-60";
const ghost = "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold text-fg-soft hover:text-fg";
const CURRENCIES = ["USD", "AUD", "GBP", "EUR", "CAD", "PHP", "AED", "SGD"];

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmt = (n: number, currency: string) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Open the invoice as its own page and print it (or save as PDF). */
function printInvoice(inv: Invoice, clientName: string, currency: string, from: string) {
  const w = window.open("", "_blank");
  if (!w) return;
  const rows = inv.lines
    .map((l) => `<tr><td>${esc(l.description)}</td><td class="n">${l.quantity}</td><td class="n">${esc(fmt(l.rate, currency))}</td><td class="n">${esc(fmt(lineTotal(l), currency))}</td></tr>`)
    .join("");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(inv.number)}</title><style>
body{font:14px/1.5 system-ui,sans-serif;color:#111;max-width:720px;margin:40px auto;padding:0 24px}
h1{font-size:28px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:24px}
th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left}.n{text-align:right}.total{font-size:18px;font-weight:700}
.meta{display:flex;justify-content:space-between;margin-top:16px}</style></head><body>
<h1>Invoice ${esc(inv.number)}</h1>
<div class="meta"><div><strong>From</strong><br>${esc(from)}</div><div><strong>To</strong><br>${esc(clientName)}</div>
<div><strong>Date</strong> ${esc(inv.date)}<br><strong>Due</strong> ${esc(inv.due)}</div></div>
<table><thead><tr><th>Description</th><th class="n">Hours</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody>
<tfoot><tr><td colspan="3" class="n total">Total</td><td class="n total">${esc(fmt(invoiceTotal(inv), currency))}</td></tr></tfoot></table>
<script>window.onload=function(){window.print()}</script></body></html>`);
  w.document.close();
}

/** A member's own clients: rates, hours, and invoices made from those hours. */
export default function Clients({ myName }: { myName: string }) {
  const { data, set, status, message } = useDesk<ClientBook>("clients", { clients: [], hours: [], invoices: [] });
  const [client, setClient] = useState({ name: "", currency: "USD", rate: "" });
  const [entry, setEntry] = useState(() => ({ client: "", date: localToday(), hours: "", note: "" }));
  const [error, setError] = useState("");
  const byId = new Map(data.clients.map((c) => [c.id, c]));

  function addClient(e: FormEvent) {
    e.preventDefault();
    const rate = Number(client.rate);
    if (!client.name.trim() || !(rate >= 0)) return setError("Give the client a name and an hourly rate.");
    setError("");
    set({ ...data, clients: [...data.clients, { id: newId(), name: client.name.trim(), currency: client.currency, rate: money(rate) }] });
    setClient({ name: "", currency: client.currency, rate: "" });
  }

  function addHours(e: FormEvent) {
    e.preventDefault();
    const hours = Number(entry.hours);
    const who = entry.client || data.clients[0]?.id;
    if (!who || !(hours > 0 && hours <= 24)) return setError("Pick a client and enter between 0 and 24 hours.");
    setError("");
    set({ ...data, hours: [{ id: newId(), client: who, date: entry.date, hours: money(hours), note: entry.note.trim() }, ...data.hours] });
    setEntry({ ...entry, hours: "", note: "" });
  }

  const removeClient = (id: string) => {
    if (data.invoices.some((i) => i.client === id) || data.hours.some((h) => h.client === id)) return setError("This client has hours or invoices. Delete those first.");
    set({ ...data, clients: data.clients.filter((c) => c.id !== id) });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold text-fg">Clients &amp; invoices</h1>
        <p className="text-xs text-fg-faint" role="status">{saveLabel(status, message)}</p>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

      <section aria-labelledby="cl-h" className="space-y-3">
        <h2 id="cl-h" className="font-semibold text-fg">Clients</h2>
        <form onSubmit={addClient} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
          <input aria-label="Client name" maxLength={80} placeholder="Client name" value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} className={field} />
          <select aria-label="Currency" value={client.currency} onChange={(e) => setClient({ ...client, currency: e.target.value })} className={field}>
            {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input aria-label="Hourly rate" type="number" min="0" step="0.01" placeholder="Rate / hour" value={client.rate} onChange={(e) => setClient({ ...client, rate: e.target.value })} className={field} />
          <button type="submit" className={button}><Plus size={14} aria-hidden /> Add</button>
        </form>
        {data.clients.map((c) => {
          const open = unbilled(data, c.id);
          const owed = money(open.reduce((s, h) => s + h.hours, 0));
          return (
            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-panel p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-fg">{c.name}</p>
                <p className="text-sm text-fg-faint">{fmt(c.rate, c.currency)} an hour · {owed} unbilled hours ({fmt(money(owed * c.rate), c.currency)})</p>
              </div>
              <button type="button" disabled={!open.length} onClick={() => set(invoiceHours(data, c.id, newId(), localToday(), 7))} className={ghost}><FileText size={12} aria-hidden /> Invoice unbilled hours</button>
              <button type="button" aria-label={`Delete ${c.name}`} onClick={() => removeClient(c.id)} className={ghost}><Trash2 size={12} aria-hidden /></button>
            </div>
          );
        })}
      </section>

      {data.clients.length > 0 && (
        <section aria-labelledby="hr-h" className="space-y-3">
          <h2 id="hr-h" className="font-semibold text-fg">Log hours</h2>
          <form onSubmit={addHours} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_2fr_auto]">
            <select aria-label="Client" value={entry.client || data.clients[0].id} onChange={(e) => setEntry({ ...entry, client: e.target.value })} className={field}>
              {data.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input aria-label="Date" type="date" required value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} className={field} />
            <input aria-label="Hours" type="number" min="0.25" max="24" step="0.25" placeholder="Hours" value={entry.hours} onChange={(e) => setEntry({ ...entry, hours: e.target.value })} className={field} />
            <input aria-label="Note" maxLength={120} placeholder="What you did" value={entry.note} onChange={(e) => setEntry({ ...entry, note: e.target.value })} className={field} />
            <button type="submit" className={button}><Plus size={14} aria-hidden /> Log</button>
          </form>
        </section>
      )}

      <section aria-labelledby="inv-h" className="space-y-3">
        <h2 id="inv-h" className="font-semibold text-fg">Invoices</h2>
        {data.invoices.length === 0 && <p className="text-[15px] text-muted">Log some hours, then invoice them from the client above.</p>}
        {data.invoices.map((inv) => {
          const c = byId.get(inv.client);
          const currency = c?.currency ?? "USD";
          return (
            <div key={inv.id} className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-panel p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-fg">{inv.number} · {c?.name ?? "Deleted client"}</p>
                <p className="text-sm text-fg-faint">{inv.date}, due {inv.due} · {fmt(invoiceTotal(inv), currency)}</p>
              </div>
              <label className="flex items-center gap-1.5 text-sm text-fg-soft">
                <input type="checkbox" checked={inv.paid} onChange={(e) => set({ ...data, invoices: data.invoices.map((x) => (x.id === inv.id ? { ...x, paid: e.target.checked } : x)) })} /> Paid
              </label>
              <button type="button" onClick={() => printInvoice(inv, c?.name ?? "", currency, myName)} className={ghost}><Printer size={12} aria-hidden /> Print / PDF</button>
            </div>
          );
        })}
      </section>
    </div>
  );
}
