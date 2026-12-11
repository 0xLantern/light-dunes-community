// Checks the study helper's Bible references against the exported verse index
// (api/bible-index.json, written by scripts/export-bible.py). The model only
// names references; verse text comes from public/bible/, never from the model.

export type Version = "BSB" | "KJV";
export type BibleIndex = Record<Version, { name: string; credit: string; books: Record<string, { osis: string; chapters: number[]; missing: string[] }> }>;
export type Shown = { book: string; osis: string; chapter: number; verse_start: number; verse_end: number; why: string; verses: number[] };

export const VERSIONS: Version[] = ["BSB", "KJV"];
export const MAX_REFS = 8;
export const MAX_SPAN = 6;

const whole = (v: unknown): v is number => Number.isInteger(v);

/**
 * Keeps references that exist in either translation, at most MAX_REFS.
 * `verses` lists the verses in the range that `version` has; empty means the
 * whole reference is missing from that translation.
 */
export function checkRefs(index: BibleIndex, version: Version, refs: unknown): Shown[] {
  if (!Array.isArray(refs)) return [];
  const out: Shown[] = [];
  for (const r of refs) {
    if (out.length >= MAX_REFS) break;
    if (!r || typeof r !== "object") continue;
    const { book, chapter, verse_start: from, verse_end: to, why } = r as Record<string, unknown>;
    if (typeof book !== "string" || !whole(chapter) || !whole(from) || !whole(to)) continue;
    const mine = index[version].books[book];
    if (!mine) continue;
    const last = Math.max(...VERSIONS.map((v) => index[v].books[book]?.chapters[chapter - 1] ?? 0));
    if (chapter < 1 || from < 1 || to < from || to > last || to - from + 1 > MAX_SPAN) continue;
    const verses: number[] = [];
    for (let v = from; v <= to; v++) {
      if (v <= (mine.chapters[chapter - 1] ?? 0) && !mine.missing.includes(`${chapter}:${v}`)) verses.push(v);
    }
    out.push({ book, osis: mine.osis, chapter, verse_start: from, verse_end: to, why: typeof why === "string" ? why.trim().slice(0, 200) : "", verses });
  }
  return out;
}
