import test from "node:test";
import assert from "node:assert/strict";
import { formatDuration, startOfWeek, todayTotal, weekTotal } from "../src/community/time-model.ts";

const at = (s) => new Date(s).getTime();
const H = 3600_000;

test("week starts on Monday at local midnight", () => {
  assert.equal(startOfWeek(at("2026-11-26T15:00:00")), at("2026-11-23T00:00:00")); // a Thursday
  assert.equal(startOfWeek(at("2026-11-29T23:59:00")), at("2026-11-23T00:00:00")); // Sunday
  assert.equal(startOfWeek(at("2026-11-30T00:00:00")), at("2026-11-30T00:00:00")); // Monday
});

test("today counts finished entries, the running timer, and only today's part of an overnight entry", () => {
  const now = at("2026-11-26T10:00:00");
  const log = {
    running: { task: "Inbox", start: at("2026-11-26T09:30:00") },
    entries: [
      { id: "a", task: "Night shift", start: at("2026-11-25T23:00:00"), end: at("2026-11-26T01:00:00") },
      { id: "b", task: "CRM", start: at("2026-11-26T08:00:00"), end: at("2026-11-26T09:00:00") },
    ],
  };
  assert.equal(todayTotal(log, now), 1 * H + 1 * H + 0.5 * H);
  assert.equal(weekTotal(log, now), 2 * H + 1 * H + 0.5 * H);
});

test("durations read as hours and minutes", () => {
  assert.equal(formatDuration(0), "0m");
  assert.equal(formatDuration(59_999), "0m");
  assert.equal(formatDuration(125 * 60_000), "2h 05m");
});
