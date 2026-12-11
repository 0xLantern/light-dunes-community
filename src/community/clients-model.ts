// A member's own clients, hours and invoices, stored as the "clients" desk
// document (api/_desk.ts). Separate from HQ, which is Xerxes's business.
export type Client = { id: string; name: string; currency: string; rate: number };
export type HoursEntry = { id: string; client: string; date: string; hours: number; note: string; invoice?: string };
export type InvoiceLine = { description: string; quantity: number; rate: number };
export type Invoice = { id: string; client: string; number: string; date: string; due: string; lines: InvoiceLine[]; paid: boolean };
export type ClientBook = { clients: Client[]; hours: HoursEntry[]; invoices: Invoice[] };

/** Money to two decimals, avoiding binary float drift (0.1 + 0.2). */
export const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function lineTotal(l: InvoiceLine): number {
  return money(money(l.quantity) * l.rate);
}

export function invoiceTotal(inv: Invoice): number {
  return money(inv.lines.reduce((sum, l) => sum + lineTotal(l), 0));
}

/** Next number in the member's sequence: INV-0001, INV-0002, … */
export function nextInvoiceNumber(invoices: Invoice[]): string {
  const highest = invoices.reduce((max, i) => Math.max(max, Number(/(\d+)$/.exec(i.number)?.[1] ?? 0)), 0);
  return `INV-${String(highest + 1).padStart(4, "0")}`;
}

/** Hours for a client not yet on an invoice. */
export function unbilled(book: ClientBook, client: string): HoursEntry[] {
  return book.hours.filter((h) => h.client === client && !h.invoice);
}

/** Turn a client's unbilled hours into an invoice; returns the new book. */
export function invoiceHours(book: ClientBook, client: string, id: string, date: string, dueDays: number): ClientBook {
  const c = book.clients.find((x) => x.id === client);
  const hours = unbilled(book, client);
  if (!c || !hours.length) return book;
  const due = new Date(`${date}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + dueDays);
  const invoice: Invoice = {
    id,
    client,
    number: nextInvoiceNumber(book.invoices),
    date,
    due: due.toISOString().slice(0, 10),
    lines: hours.map((h) => ({ description: `${h.date}${h.note ? ` · ${h.note}` : ""}`, quantity: h.hours, rate: c.rate })),
    paid: false,
  };
  const billed = new Set(hours.map((h) => h.id));
  return {
    ...book,
    hours: book.hours.map((h) => (billed.has(h.id) ? { ...h, invoice: id } : h)),
    invoices: [invoice, ...book.invoices],
  };
}
