import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkRefs } from "../api/_refs.ts";

const index = JSON.parse(readFileSync(new URL("../api/bible-index.json", import.meta.url), "utf8"));
const ref = (o) => ({ book: "John", chapter: 3, verse_start: 16, verse_end: 16, why: "God's love", ...o });

test("a real reference is kept, with its osis code and verse numbers", () => {
  assert.deepEqual(checkRefs(index, "BSB", [ref({ verse_end: 17 })]), [
    { book: "John", osis: "John", chapter: 3, verse_start: 16, verse_end: 17, why: "God's love", verses: [16, 17] },
  ]);
});

test("references that do not exist are dropped", () => {
  for (const bad of [{ book: "Hezekiah" }, { chapter: 0 }, { chapter: 22 }, { verse_start: 0 }, { verse_end: 99 }, { verse_start: 17, verse_end: 16 }, { verse_start: 1, verse_end: 7 }, { chapter: "3" }, { verse_start: 16.5 }])
    assert.deepEqual(checkRefs(index, "BSB", [ref(bad)]), [], JSON.stringify(bad));
});

test("input that is not a list of objects gives an empty list", () => {
  for (const bad of [null, "John 3:16", {}, [null, 5, "x"]]) assert.deepEqual(checkRefs(index, "BSB", bad), []);
});

test("at most 8 references are kept and why is cut to 200 characters", () => {
  const out = checkRefs(index, "KJV", Array.from({ length: 30 }, () => ref({ why: "x".repeat(500) })));
  assert.equal(out.length, 8);
  assert.equal(out[0].why.length, 200);
});

test("a missing or non-text why becomes an empty string", () => {
  assert.equal(checkRefs(index, "BSB", [ref({ why: 5 })])[0].why, "");
});

test("a verse the BSB leaves out is kept with no verses, and shown in the KJV", () => {
  const r = ref({ book: "Matthew", chapter: 17, verse_start: 21, verse_end: 21 });
  assert.deepEqual(checkRefs(index, "BSB", [r])[0].verses, []);
  assert.deepEqual(checkRefs(index, "KJV", [r])[0].verses, [21]);
});

test("a missing verse inside a range is skipped", () => {
  const r = ref({ book: "Matthew", chapter: 17, verse_start: 20, verse_end: 22 });
  assert.deepEqual(checkRefs(index, "BSB", [r])[0].verses, [20, 22]);
});
