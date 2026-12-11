// The logic behind the workspace's mini tools (src/community/Tools.tsx).
// Everything runs in the browser; nothing is uploaded.

export function countText(text: string) {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return { words, characters: text.length, noSpaces: text.replace(/\s/g, "").length, minutes: Math.max(words ? 1 : 0, Math.round(words / 230)) };
}

export type CaseStyle = "upper" | "lower" | "title" | "sentence";

export function changeCase(text: string, style: CaseStyle): string {
  if (style === "upper") return text.toUpperCase();
  if (style === "lower") return text.toLowerCase();
  if (style === "title") return text.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return text.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** Parse CSV with quoted cells (commas, quotes and newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",")).join("\n");
}

/**
 * Tidy a contact list: trim every cell, lowercase emails, drop empty rows, and
 * drop rows whose email (or, without an email column, whole row) repeats.
 */
export function cleanContacts(csv: string): { clean: string; removed: number } {
  const [header = [], ...rows] = parseCsv(csv).map((r) => r.map((v) => v.trim()));
  const emailCol = header.findIndex((h) => /e-?mail/i.test(h));
  const seen = new Set<string>();
  const kept: string[][] = [];
  let removed = 0;
  for (const r of rows) {
    if (emailCol >= 0 && r[emailCol]) r[emailCol] = r[emailCol].toLowerCase();
    const key = emailCol >= 0 && r[emailCol] ? r[emailCol] : r.join("\u0000").toLowerCase();
    if (r.every((v) => !v) || seen.has(key)) { removed++; continue; }
    seen.add(key);
    kept.push(r);
  }
  return { clean: toCsv([header, ...kept]), removed };
}

function base64UrlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

/** Read a JWT's header and payload. It does not check the signature. */
export function decodeJwt(token: string): { header: unknown; payload: unknown; expires: string | null } {
  const parts = token.trim().split(".");
  if (parts.length !== 3) throw new Error("A JWT has three parts separated by dots.");
  const header = JSON.parse(base64UrlDecode(parts[0])) as unknown;
  const payload = JSON.parse(base64UrlDecode(parts[1])) as { exp?: number };
  return { header, payload, expires: typeof payload.exp === "number" ? new Date(payload.exp * 1000).toISOString() : null };
}

export function encodeBase64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

export function decodeBase64(text: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0)));
}

/** The same moment as wall-clock time in each zone. */
export function inZones(at: Date, zones: string[]): { zone: string; time: string }[] {
  return zones.map((zone) => ({
    zone,
    time: new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at),
  }));
}
