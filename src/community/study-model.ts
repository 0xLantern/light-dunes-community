// Pure helpers for the Bible study page (Study.tsx). The shapes match api/_refs.ts.

export type Shown = { book: string; osis: string; chapter: number; verse_start: number; verse_end: number; why: string; verses: number[] };
export type BookFile = Record<string, Record<string, string>>;
export type Passage = { ref: string; lines: { n: number; text: string }[]; state: "ok" | "missing" | "failed" };

/** "John 3:16" or "John 3:16-17". */
export function refLabel(r: { book: string; chapter: number; verse_start: number; verse_end: number }): string {
  return `${r.book} ${r.chapter}:${r.verse_start}${r.verse_end > r.verse_start ? `-${r.verse_end}` : ""}`;
}

/** The verse lines for one reference, from its book file. Shows no text unless every listed verse loaded. */
export function passage(r: Shown, bookFile: BookFile | null): Passage {
  const ref = refLabel(r);
  if (r.verses.length === 0) return { ref, state: "missing", lines: [] };
  const chapter = bookFile?.[String(r.chapter)];
  const lines = r.verses.map((n) => ({ n, text: chapter?.[String(n)] }));
  if (lines.some((l) => typeof l.text !== "string")) return { ref, state: "failed", lines: [] };
  return { ref, state: "ok", lines: lines as { n: number; text: string }[] };
}
