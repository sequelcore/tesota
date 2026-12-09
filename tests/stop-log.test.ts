import { expect, it } from "vitest";
import { periodDate, stopSummary } from "../scripts/stop-log.js";

/** A log line as the Stop hook appends it. */
function line(timestamp: string, durationMs: number, outcome: string, onlyOther: boolean | null = false): string {
  return JSON.stringify({ timestamp, sessionId: "s-1", durationMs, outcome, changedFiles: onlyOther === null ? null : 1, onlyOther, blocks: 0 });
}

it("counts the runs, their median and 95th-percentile durations, each outcome, and the runs that changed only other files", () => {
  const log = [
    line("2026-12-01T10:00:00.000-08:00", 40, "passed"),
    line("2026-12-01T11:00:00.000-08:00", 10, "reused", true),
    line("2026-12-01T12:00:00.000-08:00", 30, "sent_back"),
    line("2026-12-01T13:00:00.000-08:00", 20, "passed", true),
  ].join("\n");
  expect(stopSummary(log)).toEqual({ runs: 4, unreadable: 0, medianMs: 25, p95Ms: 40,
    outcomes: { passed: 2, reused: 1, sent_back: 1 }, onlyOther: { runs: 2, medianMs: 15 } });
});

it("takes the 95th percentile by nearest rank and the median of an odd count as its middle run", () => {
  const log = Array.from({ length: 21 }, (_, k) => line("2026-12-01T10:00:00.000-08:00", k + 1, "passed")).join("\n");
  expect(stopSummary(log)).toMatchObject({ runs: 21, medianMs: 11, p95Ms: 20 });
});

it("keeps the runs from since up to, not including, until, whatever offset each was written with", () => {
  const log = [
    line("2026-12-01T07:59:59.999-08:00", 1, "passed"),
    line("2026-12-01T16:00:00.000Z", 2, "passed"),
    line("2026-12-08T07:59:59.999-08:00", 3, "passed"),
    line("2026-12-08T08:00:00.000-08:00", 4, "passed"),
  ].join("\n");
  expect(stopSummary(log, new Date("2026-12-01T08:00:00-08:00"), new Date("2026-12-08T08:00:00-08:00")))
    .toMatchObject({ runs: 2, medianMs: 2.5, p95Ms: 3 });
});

it("counts lines it cannot read instead of failing, and has no durations without runs", () => {
  const log = ["not json", JSON.stringify({ timestamp: "yesterday", durationMs: 1, outcome: "passed" }),
    JSON.stringify({ timestamp: "2026-12-01T10:00:00.000-08:00", durationMs: -1, outcome: "passed" }), ""].join("\n");
  expect(stopSummary(log)).toEqual({ runs: 0, unreadable: 3, medianMs: undefined, p95Ms: undefined, outcomes: {},
    onlyOther: { runs: 0, medianMs: undefined } });
});

it("reads a date without a time as local midnight, a date and time as given, and anything else as no date", () => {
  expect(periodDate("2026-12-08")?.getTime()).toBe(new Date(2026, 11, 8).getTime());
  expect(periodDate("2026-12-08T08:00:00Z")?.getTime()).toBe(Date.UTC(2026, 11, 8, 8));
  expect(periodDate("2026-12-08T08:00")?.getTime()).toBe(new Date(2026, 11, 8, 8).getTime());
  expect(periodDate("last week")).toBeUndefined();
});
