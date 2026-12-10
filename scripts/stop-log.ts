import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { StopRecord } from "../src/hooks/hook.js";

/**
 * Summarizes the Claude Code Stop hook's log (`StopRecord`), which each
 * repository keeps at `.git/tesota/claude-code/stops.jsonl`, over a period:
 * the runs, their median and 95th-percentile durations, the runs of each
 * outcome, and the runs whose changed files all count as other, with their
 * median. Run as a script:
 *
 *     bun scripts/stop-log.ts [--since <date>] [--until <date>] <log>...
 *
 * A date without a time, such as 2026-12-08, is local midnight (`periodDate`).
 */

export interface StopSummary {
  readonly runs: number;
  /** Lines that aren't a record, such as one cut short; blank lines aren't counted. */
  readonly unreadable: number;
  readonly medianMs: number | undefined;
  /** By nearest rank: the shortest duration at least 95% of the runs are no longer than. */
  readonly p95Ms: number | undefined;
  readonly outcomes: Readonly<Record<string, number>>;
  readonly onlyOther: { readonly runs: number; readonly medianMs: number | undefined };
}

type Run = Pick<StopRecord, "durationMs" | "onlyOther"> & { readonly time: number; readonly outcome: string };

/** A log line as a run, or undefined when it isn't a record the hook writes. */
function run(line: string): Run | undefined {
  let value: unknown;
  try { value = JSON.parse(line); } catch { return undefined; }
  if (typeof value !== "object" || value === null) return undefined;
  const timestamp: unknown = Reflect.get(value, "timestamp");
  const durationMs: unknown = Reflect.get(value, "durationMs");
  const outcome: unknown = Reflect.get(value, "outcome");
  const onlyOther: unknown = Reflect.get(value, "onlyOther");
  const time = typeof timestamp === "string" ? Date.parse(timestamp) : Number.NaN;
  if (Number.isNaN(time) || typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0 || typeof outcome !== "string") {
    return undefined;
  }
  return { time, durationMs, outcome, onlyOther: onlyOther === true };
}

function median(sorted: readonly number[]): number | undefined {
  if (sorted.length === 0) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The runs `log` holds that started from `since` up to, not including, `until`, summarized. */
export function stopSummary(log: string, since?: Date, until?: Date): StopSummary {
  const lines = log.split(/\r?\n/u).filter((line) => line.trim() !== "");
  const read = lines.map(run);
  const runs = read.filter((entry): entry is Run => entry !== undefined)
    .filter(({ time }) => (since === undefined || time >= since.getTime()) && (until === undefined || time < until.getTime()));
  const durations = runs.map(({ durationMs }) => durationMs).sort((a, b) => a - b);
  const outcomes: Record<string, number> = {};
  for (const { outcome } of runs) outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  const other = runs.filter(({ onlyOther }) => onlyOther === true).map(({ durationMs }) => durationMs).sort((a, b) => a - b);
  return { runs: runs.length, unreadable: read.filter((entry) => entry === undefined).length, medianMs: median(durations),
    p95Ms: durations.length === 0 ? undefined : durations[Math.ceil(0.95 * durations.length) - 1], outcomes,
    onlyOther: { runs: other.length, medianMs: median(other) } };
}

function duration(ms: number | undefined): string {
  return ms === undefined ? "none" : `${(ms / 60_000).toFixed(1)} min (${Math.round(ms)} ms)`;
}

/**
 * `text` as a date: a date without a time at local midnight, where `Date` would take UTC's; a date and time as `Date` reads
 * it, local without an offset. Undefined when it is no date.
 */
export function periodDate(text: string): Date | undefined {
  const date = new Date(/^\d{4}-\d\d-\d\d$/u.test(text) ? `${text}T00:00` : text);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** The summary as the script prints it. */
function summaryText({ runs, unreadable, medianMs, p95Ms, outcomes, onlyOther }: StopSummary): string {
  return [`Stop hook runs: ${runs}${unreadable === 0 ? "" : `, and ${unreadable} unreadable lines`}`,
    `Duration: median ${duration(medianMs)}, 95th percentile ${duration(p95Ms)}`,
    ...Object.entries(outcomes).sort(([a], [b]) => a.localeCompare(b)).map(([outcome, count]) => `  ${outcome}: ${count}`),
    `Only other files changed (documentation, configuration, assets, generated): ${onlyOther.runs}, median ${duration(onlyOther.medianMs)}`,
    ""].join("\n");
}

const usage = "Usage: bun scripts/stop-log.ts [--since <date>] [--until <date>] <log>...\nA date without a time is local midnight.\n";

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { since: { type: "string" }, until: { type: "string" } } });
  const since = values.since === undefined ? undefined : periodDate(values.since);
  const until = values.until === undefined ? undefined : periodDate(values.until);
  if (positionals.length === 0 || (values.since !== undefined && since === undefined) || (values.until !== undefined && until === undefined)) {
    process.stderr.write(usage);
    process.exitCode = 2;
  } else {
    try {
      process.stdout.write(summaryText(stopSummary(positionals.map((path) => readFileSync(path, "utf8")).join("\n"), since, until)));
    } catch (error) {
      process.stderr.write(`Could not read a log: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  }
}
