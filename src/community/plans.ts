// Light Dunes is free for everyone: pay or donate what you can. A confirmed donation
// makes the member a Supporter for a year (a badge only; nothing is locked).
// Used by the API (api/_plans.ts and the features it limits) and the Support page.

export const CURRENCY = "AED";

/** Suggested donation amounts in AED; any amount from MIN_DONATION to MAX_DONATION is accepted. */
export const SUGGESTED = [10, 25, 50, 100] as const;
export const MIN_DONATION = 1;
export const MAX_DONATION = 10_000;

/** How long one confirmed donation shows the Supporter badge. */
export const SUPPORTER_MONTHS = 12;

/** The same for every member: there is no paid plan. The AI cap only protects the shared AI bill. */
export const LIMITS = { aiDaily: 20, deskBytes: 1_000_000 } as const;

/** True while the member is a Supporter (stored as proUntil). */
export function isPro(member: { proUntil?: number } | null | undefined, now: number): boolean {
  return Boolean(member?.proUntil && member.proUntil > now);
}

/** Supporter until: extends from today or from the current end date, whichever is later. */
export function extendPro(currentUntil: number | undefined, months: number, now: number): number {
  const from = new Date(Math.max(currentUntil ?? 0, now));
  from.setUTCMonth(from.getUTCMonth() + months);
  return from.getTime();
}
