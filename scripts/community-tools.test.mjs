import test from "node:test";
import assert from "node:assert/strict";
import { changeCase, cleanContacts, countText, decodeBase64, decodeJwt, encodeBase64, inZones, parseCsv } from "../src/community/tools-model.ts";

test("word counts and case styles", () => {
  assert.deepEqual(countText("  Hello  world \n"), { words: 2, characters: 16, noSpaces: 10, minutes: 1 });
  assert.equal(countText("").words, 0);
  assert.equal(changeCase("hello WORLD-wide", "title"), "Hello World-Wide");
  assert.equal(changeCase("first. second! third", "sentence"), "First. Second! Third");
});

test("CSV keeps quoted commas, quotes and newlines", () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi""\nthere"\r\n1,2,3'), [["a", "b, c", 'say "hi"\nthere'], ["1", "2", "3"]]);
});

test("contact cleaner dedupes by email, lowercases it and drops blank rows", () => {
  const { clean, removed } = cleanContacts("Name,Email\n Ana , ANA@x.com\nAna B,ana@x.com\n,\nBo,bo@x.com\n");
  assert.equal(clean, "Name,Email\nAna,ana@x.com\nBo,bo@x.com");
  assert.equal(removed, 2);
});

test("base64 round-trips unicode; JWT payload and expiry are read", () => {
  assert.equal(decodeBase64(encodeBase64("Salamat po ✓")), "Salamat po ✓");
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${part({ alg: "HS256" })}.${part({ sub: "42", exp: 1_800_000_000 })}.sig`;
  const d = decodeJwt(jwt);
  assert.deepEqual(d.payload, { sub: "42", exp: 1_800_000_000 });
  assert.equal(d.expires, "2027-01-15T08:00:00.000Z");
  assert.throws(() => decodeJwt("not-a-jwt"), /three parts/);
});

test("one moment shown in several time zones", () => {
  const rows = inZones(new Date("2026-11-26T12:00:00Z"), ["Asia/Manila", "America/New_York"]);
  assert.equal(rows[0].time, "Thu 20:00");
  assert.equal(rows[1].time, "Thu 07:00");
});
