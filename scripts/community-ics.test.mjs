import test from "node:test";
import assert from "node:assert/strict";
import { eventIcs } from "../src/community/ics.ts";

const e = { id: "ab12", title: "Demo day; bring, laptops", at: Date.UTC(2026, 11, 9, 15, 30), place: "Dubai Marina", link: "https://meet.example/x", detail: "Line one\nLine two \\ done" };

test("an event becomes a one-hour calendar entry with escaped text", () => {
  const ics = eventIcs(e, Date.UTC(2026, 11, 6, 8, 0, 5));
  const lines = ics.split("\r\n");
  assert.equal(lines[0], "BEGIN:VCALENDAR");
  assert.equal(lines.at(-2), "END:VCALENDAR");
  assert.equal(lines.at(-1), "");
  assert.ok(lines.includes("UID:ab12@lightdunes"));
  assert.ok(lines.includes("DTSTAMP:20261206T080005Z"));
  assert.ok(lines.includes("DTSTART:20261209T153000Z"));
  assert.ok(lines.includes("DTEND:20261209T163000Z"));
  assert.ok(lines.includes("SUMMARY:Demo day\\; bring\\, laptops"));
  assert.ok(lines.includes("LOCATION:Dubai Marina"));
  assert.ok(lines.includes("URL:https://meet.example/x"));
  assert.ok(lines.includes("DESCRIPTION:Line one\\nLine two \\\\ done\\n\\nhttps://meet.example/x"));
});

test("long lines fold at 75 characters; empty fields are left out", () => {
  const ics = eventIcs({ ...e, place: "", link: "", detail: "x".repeat(200) }, 0);
  assert.equal(ics.includes("LOCATION"), false);
  assert.equal(ics.includes("URL"), false);
  for (const line of ics.split("\r\n")) assert.ok(line.length <= 75, line);
  assert.equal(ics.replace(/\r\n /g, "").includes(`DESCRIPTION:${"x".repeat(200)}`), true);
});
