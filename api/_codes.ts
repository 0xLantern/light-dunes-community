// Promo and sponsor codes (batch 7). Shared by the request form (api/_workshops.ts), the host's booking page and the
// owner's tools (api/_deals.ts), and the invoice (api/_hosting.ts). Spec: docs/superpowers/specs/2026-12-06-workshops-7-design.md
// Keys, under community:v1:
//   wcode:<CODE>   JSON Code;  wcodes  set of codes
import { K, type Deps } from "./_community.js";
import type { WorkshopRequest } from "./_workshops.js";

export type Code = {
  code: string; kind: "promo" | "sponsor";
  /** Promo: percent off or an amount off. Sponsor: the most it covers per booking (amount). */
  percent?: number; amount?: number;
  /** Last day it works (YYYY-MM-DD); empty means no end. limit 0 means no limit. */
  expires: string; limit: number; used: number;
  /** lang "ar": the sponsor's invoice email is in Arabic (batch 8). */
  sponsor?: { name: string; email: string; lang?: "ar" };
};
export const CODE_RE = /^[A-Z0-9-]{3,20}$/;
const round2 = (n: number) => Math.round(n * 100) / 100;

export async function readCode(redis: Deps["redis"], raw: string): Promise<Code | null> {
  const code = raw.trim().toUpperCase();
  if (!CODE_RE.test(code)) return null;
  const [x] = await redis([["GET", `${K}wcode:${code}`]]);
  return typeof x === "string" ? (JSON.parse(x) as Code) : null;
}

/** Checks a code and puts it on the request (the caller saves it). Returns an error message, or null when it worked. */
export async function takeCode(redis: Deps["redis"], r: WorkshopRequest, raw: string, now: number): Promise<string | null> {
  if (r.code) return "A code is already on this booking.";
  const c = await readCode(redis, raw);
  if (!c) return "That code doesn't exist.";
  if (c.expires && new Date(now).toISOString().slice(0, 10) > c.expires) return "That code has expired.";
  if (c.limit && c.used >= c.limit) return "That code has been used up.";
  // shortcut: read-then-write count, so two hosts in the same second could pass a limit by one; move to INCR if limits get tight.
  c.used++;
  await redis([["SET", `${K}wcode:${c.code}`, JSON.stringify(c)]]);
  r.code = { code: c.code, kind: c.kind, ...(c.percent ? { percent: c.percent } : {}), ...(c.amount ? { amount: c.amount } : {}), ...(c.sponsor ? { sponsor: c.sponsor } : {}) };
  return null;
}

/** The negative invoice line for a request's code, or null. items are the owner's own (non-negative) lines. */
export function codeLine(c: NonNullable<WorkshopRequest["code"]>, items: { amount: number }[]): { label: string; amount: number } | null {
  const sub = items.reduce((n, x) => n + x.amount, 0);
  const off = c.percent ? round2((sub * c.percent) / 100) : Math.min(c.amount ?? 0, sub);
  if (off <= 0) return null;
  const label = c.kind === "sponsor" ? `Covered by ${c.sponsor?.name ?? "a sponsor"}` : `Promo ${c.code}${c.percent ? ` (${c.percent}% off)` : ""}`;
  return { label, amount: -round2(off) };
}
