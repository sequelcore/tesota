import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generatedPaths } from "../change/change-lines.js";
import { git } from "../change/git.js";
import { parseJson } from "../lib/json.js";
import { type Receipt, receiptFindings } from "../receipt/receipt.js";
import { pathsFromBase } from "../verify/settle.js";
import { isSourcePath, isTestPath } from "../change/file-changes.js";
import { changeCategory } from "../change/change-category-rule.js";
import { type Output, verifyCommand } from "../verify/verify.js";
import { failureSendsBack, keepsSessionBase, reusesVerification, type StopDecision, stopBlocks, stopDecision, type StopOutcome,
  stopOutcome } from "./stop-rule.js";

/**
 * `tesota hook claude-code <session-start|stop>`: Claude Code's hooks. Session
 * start records the commit `HEAD` names as the session's base, and the ref
 * it names; stop verifies the checkout against that base, or against where
 * the branch began once the session left it (`keepsSessionBase`), for at
 * most `verificationLimitMs`, and sends the agent back while a check fails
 * that the change caused (`stopDecision`). The input is the
 * hook's JSON on stdin; state lives in the Git folder, one file per session,
 * beside a log of every stop (`StopRecord`), so nothing lands in the project.
 */

/**
 * How long a stop verifies before it reports verification unfinished: the
 * plugin's hook timeout of 30 minutes (plugin/hooks/hooks.json) less a
 * minute, in which the stopped run settles (`STOP_INVENTORY_TIME_LIMIT_MS`
 * and the stopped checks' own ending) and the hook reports, rather than
 * Claude Code ending the hook with nothing said.
 */
export const verificationLimitMs: number = 29 * 60_000;

export const hookUsage = "Usage: tesota hook claude-code <session-start|stop> [--cap <n>]\n";

const help = `${hookUsage}
Claude Code's hooks, as the Tesota plugin installs them. session-start
records the commit HEAD names as the session's base. stop verifies the
checkout against it, or, once the session switched branches or the base
left HEAD's history, against the commit the branch started from. It
reuses the last verification of the same change when it finished and
found no check failing that the change caused, and stops
verifying after ${verificationLimitMs / 60_000} minutes. It sends the agent back to work while such a
check fails, at most --cap times in a row (default 3). Any other outcome
lets it finish; a check that fails without the change too, findings for
a reviewer, verification that didn't finish, or a receipt Tesota could
not write, is shown to the user.

Reads the hook's JSON on stdin. Exit codes: 0 the hook ran, its decision on
stdout as Claude Code reads it; 1 the input could not be read; 2 usage error.
`;

const defaultCap = 3;
/** How much of the receipt the agent reads when it is sent back; the file holds all of it. */
const reasonLimit = 6000;

interface HookInput { readonly sessionId: string; readonly cwd: string | undefined; readonly continuing: boolean }

/**
 * A session's state: its base and the ref `HEAD` named then, the blocks in a
 * row, and the last verification's fingerprint, exit, and whether it found
 * a check failing that the change caused.
 */
interface SessionState {
  readonly base: string;
  readonly ref: string;
  readonly blocks: number;
  readonly fingerprint?: string;
  readonly exit?: number;
  readonly failed?: boolean;
}

type Parsed = { readonly help: true } | { readonly event: "session-start" | "stop"; readonly cap: number };

function parsed(args: readonly string[]): Parsed | string {
  if (args.includes("--help") || args.includes("-h")) return { help: true };
  const [agent, event, ...rest] = args;
  if (agent !== "claude-code") return agent === undefined ? "Name the agent: claude-code." : `No hook for ${agent}; Tesota has hooks for claude-code.`;
  if (event !== "session-start" && event !== "stop") return event === undefined ? "Name the event: session-start or stop." : `No claude-code hook for ${event}.`;
  try {
    const { values } = parseArgs({ args: rest, strict: true, allowPositionals: false, options: { cap: { type: "string" } } });
    if (values.cap === undefined) return { event, cap: defaultCap };
    if (!/^\d{1,3}$/u.test(values.cap)) return `--cap takes a whole number of blocks, 0 or more; got ${values.cap}.`;
    return { event, cap: Number(values.cap) };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The fields Tesota reads from the hook's input, checked at the boundary: the session id names a file, so it holds no path. */
function hookInput(text: string): HookInput | string {
  let input: unknown;
  try { input = parseJson(text); } catch { return "its input is not JSON"; }
  if (typeof input !== "object" || input === null) return "its input is not a JSON object";
  const sessionId: unknown = Reflect.get(input, "session_id");
  const cwd: unknown = Reflect.get(input, "cwd");
  const active: unknown = Reflect.get(input, "stop_hook_active");
  if (typeof sessionId !== "string" || !/^[\w-]{1,128}$/u.test(sessionId)) return "session_id is missing or holds more than letters, digits, - and _";
  if (cwd !== undefined && typeof cwd !== "string") return "cwd is not a string";
  if (active !== undefined && typeof active !== "boolean") return "stop_hook_active is not true or false";
  return { sessionId, cwd, continuing: active === true };
}

function readState(file: string): SessionState | undefined {
  try {
    const state: unknown = parseJson(readFileSync(file, "utf8"));
    if (typeof state !== "object" || state === null) return undefined;
    const base: unknown = Reflect.get(state, "base");
    const ref: unknown = Reflect.get(state, "ref");
    const blocks: unknown = Reflect.get(state, "blocks");
    const fingerprint: unknown = Reflect.get(state, "fingerprint");
    const exit: unknown = Reflect.get(state, "exit");
    const failed: unknown = Reflect.get(state, "failed");
    if (typeof base !== "string" || typeof ref !== "string" || typeof blocks !== "number" || !Number.isInteger(blocks) || blocks < 0) return undefined;
    return { base, ref, blocks, ...typeof fingerprint === "string" ? { fingerprint } : {}, ...typeof exit === "number" ? { exit } : {},
      ...typeof failed === "boolean" ? { failed } : {} };
  } catch { return undefined; }
}

/** The ref `HEAD` names, such as `refs/heads/main`; `HEAD` when it is detached. */
async function headRef(root: string): Promise<string | undefined> {
  return (await git(root, ["rev-parse", "--symbolic-full-name", "HEAD"]))?.trim() || undefined;
}

/**
 * The refs that `ref` becomes under each remote's fetch refspecs
 * (`remote.<name>.fetch`): the branch's own remote-tracking copy on each
 * remote, however it was pushed. Undefined when Git can't list them.
 */
async function ownCopies(root: string, ref: string): Promise<string[] | undefined> {
  const config = await git(root, ["config", "--list"]);
  if (config === undefined) return undefined;
  const copies: string[] = [];
  for (const [, spec = ""] of config.split("\n").map((line) => /^remote\..+\.fetch=(.*)$/u.exec(line.trim()) ?? [])) {
    // A negative refspec (^) only narrows what is fetched; a refspec without a destination maps to no ref.
    const [source = "", destination] = spec.replace(/^\+/u, "").split(":");
    if (source.startsWith("^") || destination === undefined || destination === "") continue;
    const [before = "", after] = source.split("*");
    if (after === undefined) { if (source === ref) copies.push(destination); continue; }
    if (ref.length >= before.length + after.length && ref.startsWith(before) && ref.endsWith(after)) {
      copies.push(destination.replace("*", ref.slice(before.length, ref.length - after.length)));
    }
  }
  return copies;
}

/**
 * Where the branch `ref` names began: the parent of the oldest commit on
 * `HEAD`'s first-parent history that no other branch, tag or remote ref
 * holds, aside from the branch's own copies on its remotes (`ownCopies`);
 * `HEAD` itself when another ref holds it. Its upstream counts as another
 * ref when it is another branch, since a branch made from a remote branch
 * builds on it. Undefined when Git can't tell, or no other ref holds a
 * commit of it.
 */
async function forkPoint(root: string, ref: string): Promise<string | undefined> {
  const copies = await ownCopies(root, ref);
  const refs = await git(root, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"]);
  if (copies === undefined || refs === undefined) return undefined;
  const others = refs.split("\n").filter((name) => name !== "" && name !== ref && !copies.includes(name));
  // Excluded on stdin, which --not would not reach, so no number of refs overflows the command line.
  const own = await git(root, ["rev-list", "--first-parent", "--parents", "HEAD", "--stdin"], others.map((name) => `^${name}\n`).join(""));
  if (own === undefined) return undefined;
  const oldest = own.trim().split("\n").at(-1)?.split(" ") ?? [];
  if (oldest[0] === undefined || oldest[0] === "") return (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]))?.trim();
  return oldest[1];
}

/**
 * The base a stop verifies against: the session's while `HEAD` names the
 * ref it named at session start and the base is still in its history
 * (`keepsSessionBase`); otherwise where the branch began (`forkPoint`).
 * Undefined when nothing shows where it began.
 */
async function sessionBase(root: string, state: SessionState, ref: string): Promise<string | undefined> {
  const ancestor = await git(root, ["merge-base", "--is-ancestor", state.base, "HEAD"]);
  if (keepsSessionBase(ref === state.ref, ancestor !== undefined)) return state.base;
  return await forkPoint(root, ref);
}

/**
 * What verification would see: the diff against the base, tracked or not.
 * Undefined when Git can't show it whole, so verification runs.
 */
async function fingerprint(cwd: string, base: string): Promise<string | undefined> {
  const diff = await git(cwd, ["diff", "--binary", base]);
  const untracked = await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (diff === undefined || untracked === undefined) return undefined;
  const hash = createHash("sha256").update(base).update("\0").update(diff);
  for (const path of untracked.split("\0").filter((name) => name !== "").sort()) {
    hash.update("\0").update(path).update("\0");
    try { hash.update(readFileSync(join(cwd, path))); } catch { hash.update("unreadable"); }
  }
  return hash.digest("hex");
}

/** Where a session's state and receipt live, and how to save the state; `log` is every session's. */
interface SessionFiles { readonly folder: string; readonly state: string; readonly receipt: string; readonly log: string }

function saveState(files: SessionFiles, state: SessionState): void {
  mkdirSync(files.folder, { recursive: true });
  writeFileSync(files.state, `${JSON.stringify(state)}\n`);
}

/**
 * Whether a receipt holds a check failing that the change caused: a proof
 * or a model that fails, or a command that fails unless it fails on the base
 * too with no test pinned on the change (`failureSendsBack`).
 */
function changeFailed(receipt: Receipt): boolean {
  if (receiptFindings(receipt).some(({ standing, failed, check }) => standing === "decide" && failed === true && check !== "tests")) return true;
  return receipt.codeEvidence.tests.some(({ evidence, origin, baseline }) => evidence.outcome === "failed" && evidence.invalidated === undefined
    && failureSendsBack(origin?.cause === "introduced", baseline?.outcome === "failed" || baseline?.outcome === "timed_out"));
}

/**
 * How a stop's verification ended: `failed` when a check failed that the change caused, `limited` when it ran past `verificationLimitMs`,
 * `interrupted` when the hook's own process was interrupted, `reused` when it is the last verification's result, `nothingDiffers` when
 * nothing differed from the base.
 */
interface Verified {
  readonly exit: number; readonly failed: boolean; readonly limited: boolean; readonly interrupted: boolean; readonly reused: boolean;
  readonly nothingDiffers: boolean; readonly markdown: string; readonly problem: string;
}

/**
 * How verification ends for the checkout as it stands: the last result when
 * nothing changed since (`fingerprint`) and it found no check failing that
 * the change caused (`reusesVerification`), otherwise a new run, stopped
 * after `limitMs`, whose receipt is saved for the agent and the user.
 */
async function verification(root: string, base: string, current: string | undefined, state: SessionState | undefined, files: SessionFiles,
  signal: AbortSignal | undefined, limitMs: number): Promise<Verified> {
  if (current !== undefined && state?.exit !== undefined && state.failed !== undefined
    && reusesVerification(current === state.fingerprint, state.exit, state.failed)) {
    let markdown = "";
    try { markdown = readFileSync(files.receipt, "utf8"); } catch { /* the receipt went away; the result stands */ }
    return { exit: state.exit, failed: false, limited: false, interrupted: false, reused: true, nothingDiffers: false, markdown, problem: "" };
  }
  let markdown = "";
  let problem = "";
  let failed = false;
  const limit = new AbortController();
  const timer = setTimeout(() => { limit.abort(); }, limitMs);
  try {
    const exit = await verifyCommand(["--base", base], root, { out: (text) => { markdown += text; }, error: (text) => { problem += text; } },
      signal === undefined ? limit.signal : AbortSignal.any([signal, limit.signal]), (receipt) => { failed = changeFailed(receipt); });
    if (markdown !== "") {
      mkdirSync(files.folder, { recursive: true });
      writeFileSync(files.receipt, markdown);
    }
    return { exit, failed: exit === 1 && failed, limited: limit.signal.aborted, interrupted: signal?.aborted === true, reused: false,
      nothingDiffers: problem.startsWith("Nothing differs"), markdown, problem };
  } finally { clearTimeout(timer); }
}

/** What the user reads when the agent finishes anyway: none when it verified or nothing differed. */
function finishMessage(decision: StopDecision, cap: number, { exit, limited, interrupted, nothingDiffers, markdown, problem }: Verified,
  receipt: string): string | undefined {
  if (decision === "give_up") {
    return `Tesota: a check still failed after the agent was sent back ${cap} times in a row, so it was let finish. Receipt: ${receipt}`;
  }
  if (limited) {
    return `Tesota: verification didn't finish within the stop's ${verificationLimitMs / 60_000} minutes, so the change is not verified. Receipt: ${receipt}`;
  }
  if (interrupted) return `Tesota: verification was interrupted, so the change is not verified.${markdown === "" ? "" : ` Receipt: ${receipt}`}`;
  if (exit === 1) return `Tesota: a check failed that fails without the change too, so the agent was let finish. Receipt: ${receipt}`;
  if (exit === 4) return `Tesota: ${/Evidence standing: (\w+)/u.exec(markdown)?.[1] ?? "incomplete"}, with findings for a reviewer. Receipt: ${receipt}`;
  if (exit === 0 || nothingDiffers) return undefined;
  const why = problem.trim().split("\n").at(-1) ?? "";
  return `Tesota could not verify the change: ${why === "" ? `tesota verify exited ${exit}` : why}`;
}

/** How a stop ended, the blocks in a row it saved, and the base it verified against, if it had one. */
interface StopRun { readonly outcome: StopOutcome; readonly blocks: number; readonly base: string | undefined }

/** The Stop hook: verify against the session's base, decide (`stopDecision`), save the count, and write the decision. */
async function stopHook(root: string, head: string, ref: string, read: HookInput, cap: number, state: SessionState | undefined,
  files: SessionFiles, write: Output, signal: AbortSignal | undefined, limitMs: number): Promise<StopRun> {
  // A session that started before the hook was installed verifies against the commit it finds now.
  const base = state === undefined ? head : await sessionBase(root, state, ref);
  if (base === undefined) {
    // As outside Git, there is no base to verify against; the session's own base would count other work as its change.
    if (state !== undefined) saveState(files, { base: state.base, ref: state.ref, blocks: 0 });
    write.out(`${JSON.stringify({ systemMessage: "Tesota could not tell which commit this branch started from, as no other branch, " +
      "tag or remote ref holds one of its commits, so it did not verify the change." })}\n`);
    return { outcome: "nothing_to_verify", blocks: 0, base };
  }
  const current = await fingerprint(root, base);
  const verified = await verification(root, base, current, state, files, signal, limitMs);
  const { exit, failed, markdown } = verified;
  const decision = stopDecision(failed, read.continuing, state?.blocks ?? 0, cap);
  const blocks = stopBlocks(decision, read.continuing, state?.blocks ?? 0);
  saveState(files, { base, ref, blocks, ...current === undefined ? {} : { fingerprint: current }, exit, failed });
  const outcome = stopOutcome(verified.reused, decision, verified.limited, verified.interrupted, exit, verified.nothingDiffers);
  if (decision === "block") {
    const shown = markdown.length > reasonLimit ? `${markdown.slice(0, reasonLimit)}\n…` : markdown;
    write.out(`${JSON.stringify({ decision: "block",
      reason: `A check failed in tesota verify. Fix the change so it passes, then finish. Receipt: ${files.receipt}\n\n${shown}` })}\n`);
    return { outcome, blocks, base };
  }
  const message = finishMessage(decision, cap, verified, files.receipt);
  if (message !== undefined) write.out(`${JSON.stringify({ systemMessage: message })}\n`);
  return { outcome, blocks, base };
}

/**
 * One stop, as a line of the Stop hook's log (`stops.jsonl`, JSON Lines) beside the sessions' state: when it started, in local
 * time with its offset from UTC; how long it ran, up to appending this line; how it ended (`stopOutcome`); how many paths
 * differ from the base, as the receipt lists them (`pathsFromBase`), and whether every one counts as other in the receipt's
 * changed lines (`changeCategory`): documentation, configuration, manifests, assets or generated files, never tests or
 * implementation; both null without a base, or when Git can't list them within `logGitLimitMs`; and the blocks in a row after it.
 */
export interface StopRecord {
  readonly timestamp: string;
  readonly sessionId: string;
  readonly durationMs: number;
  readonly outcome: StopOutcome;
  readonly changedFiles: number | null;
  readonly onlyOther: boolean | null;
  readonly blocks: number;
}

/** `date` in local time as RFC 3339 writes it, with its offset from UTC, such as `2026-12-08T22:15:00.000-08:00`. */
function localTimestamp(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, -1);
  const hours = String(Math.trunc(Math.abs(offset) / 60)).padStart(2, "0");
  return `${local}${offset < 0 ? "-" : "+"}${hours}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
}

/**
 * How long the log may read Git for what changed, after the decision is written and before the hook exits: Claude Code's
 * timeout runs until then. Listing 5,619 paths changed across 2,000 commits of a 10,476-file repository took 1.1 seconds.
 */
export const logGitLimitMs: number = 5_000;

/**
 * Appends `run` to the log, with how long the stop ran since `begun` (`performance.now()`), the log's Git included; a log that
 * can't be written leaves the stop as it was, its decision already written.
 */
async function logStop(root: string, files: SessionFiles, sessionId: string, started: Date, begun: number, run: StopRun): Promise<void> {
  try {
    const limit = AbortSignal.timeout(logGitLimitMs);
    const changed = run.base === undefined ? undefined : (await pathsFromBase(root, run.base, limit))?.all;
    const generated = changed === undefined ? new Set<string>() : await generatedPaths(root, changed, limit);
    const durationMs = Math.round(performance.now() - begun);
    const record: StopRecord = { timestamp: localTimestamp(started), sessionId, durationMs, outcome: run.outcome, changedFiles: changed?.length ?? null,
      onlyOther: changed === undefined ? null : changed.length > 0
        && changed.every((path) => changeCategory(isTestPath(path), generated.has(path), isSourcePath(path)) === "other"),
      blocks: run.blocks };
    mkdirSync(files.folder, { recursive: true });
    appendFileSync(files.log, `${JSON.stringify(record)}\n`);
  } catch { /* the log is for measuring stops, never a reason to fail one */ }
}

/**
 * `tesota hook` in `cwd`, reading the hook's input with `input`: writes the
 * decision and returns the exit code. A stop verifies for at most `limitMs`.
 */
export async function hookCommand(args: readonly string[], cwd: string, write: Output, input: () => Promise<string>, signal?: AbortSignal,
  limitMs: number = verificationLimitMs): Promise<number> {
  const started = new Date();
  const begun = performance.now();
  const options = parsed(args);
  if (typeof options === "string") {
    write.error(`${options}\n${hookUsage}`);
    return 2;
  }
  if ("help" in options) {
    write.out(help);
    return 0;
  }
  const read = hookInput(await input());
  if (typeof read === "string") {
    write.error(`tesota hook claude-code ${options.event}: ${read}, so it did nothing.\n`);
    return 1;
  }
  const root = read.cwd ?? cwd;
  const gitDir = (await git(root, ["rev-parse", "--absolute-git-dir"]))?.trim();
  const head = (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]))?.trim();
  const ref = await headRef(root);
  // Outside Git, or before a first commit, there is no base to verify against.
  if (gitDir === undefined || gitDir === "" || head === undefined || head === "" || ref === undefined) return 0;
  const folder = join(gitDir, "tesota", "claude-code");
  const files = { folder, state: join(folder, `${read.sessionId}.json`), receipt: join(folder, `${read.sessionId}.md`),
    log: join(folder, "stops.jsonl") };
  const state = readState(files.state);
  if (options.event === "stop") {
    const run = await stopHook(root, head, ref, read, options.cap, state, files, write, signal, limitMs);
    await logStop(root, files, read.sessionId, started, begun, run);
    return 0;
  }
  // A resumed or compacted session starts again; its base stays the commit it first started at.
  if (state === undefined) saveState(files, { base: head, ref, blocks: 0 });
  return 0;
}
