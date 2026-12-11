import test from "node:test";
import assert from "node:assert/strict";
import { passage, refLabel } from "../src/community/study-model.ts";

const r = { book: "John", osis: "John", chapter: 3, verse_start: 16, verse_end: 17, why: "", verses: [16, 17] };
const file = { "3": { "16": "For God so loved…", "17": "For God did not send…" } };

test("labels a single verse and a range", () => {
  assert.equal(refLabel({ ...r, verse_end: 16 }), "John 3:16");
  assert.equal(refLabel(r), "John 3:16-17");
});

test("builds a passage from the book file", () => {
  assert.deepEqual(passage(r, file), { ref: "John 3:16-17", state: "ok", lines: [{ n: 16, text: "For God so loved…" }, { n: 17, text: "For God did not send…" }] });
});

test("a verse missing from the translation, and a file that did not load, never show text", () => {
  assert.deepEqual(passage({ ...r, verses: [] }, file), { ref: "John 3:16-17", state: "missing", lines: [] });
  assert.deepEqual(passage(r, null), { ref: "John 3:16-17", state: "failed", lines: [] });
  assert.deepEqual(passage(r, { "3": { "16": "For God so loved…" } }), { ref: "John 3:16-17", state: "failed", lines: [] });
});
