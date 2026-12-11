import test from "node:test";
import assert from "node:assert/strict";
import { invoiceHours, invoiceTotal, nextInvoiceNumber, unbilled } from "../src/community/clients-model.ts";

const book = () => ({
  clients: [{ id: "c1", name: "Acme Realty", currency: "USD", rate: 8.5 }],
  hours: [
    { id: "h1", client: "c1", date: "2026-11-24", hours: 3.25, note: "Inbox" },
    { id: "h2", client: "c1", date: "2026-11-25", hours: 1.1, note: "" },
  ],
  invoices: [],
});

test("invoice totals are rounded to cents", () => {
  assert.equal(invoiceTotal({ lines: [{ description: "", quantity: 0.1, rate: 0.2 }, { description: "", quantity: 3, rate: 33.333 }] }), 100.02);
});

test("invoice numbers continue the member's sequence", () => {
  assert.equal(nextInvoiceNumber([]), "INV-0001");
  assert.equal(nextInvoiceNumber([{ number: "INV-0009" }, { number: "INV-0002" }]), "INV-0010");
});

test("invoicing hours bills each entry once, at the client's rate, with a due date", () => {
  const after = invoiceHours(book(), "c1", "i1", "2026-11-26", 7);
  const [inv] = after.invoices;
  assert.equal(inv.number, "INV-0001");
  assert.equal(inv.due, "2026-12-03");
  assert.equal(invoiceTotal(inv), 36.98); // per line: 3.25 × 8.50 = 27.625 → 27.63, plus 1.10 × 8.50 = 9.35
  assert.deepEqual(unbilled(after, "c1"), []);
  // Nothing left to bill: the book comes back unchanged.
  assert.equal(invoiceHours(after, "c1", "i2", "2026-11-27", 7), after);
});
