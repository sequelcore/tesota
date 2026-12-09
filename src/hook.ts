import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { git } from "./git.js";
import { parseJson } from "./json.js";
import { type Output, verifyCommand } from "./verify.js";
import { keepsSessionBase, reusesVerification, type StopDecision, stopBlocks, stopDecision } from "./verification/stop-rule.js";

/**
 * `tesota hook claude-code <session-start|stop>`: Claude Code's hooks. Session
 * start records the commit `HEAD` names as the session's base, and the ref
 * it names; stop verifies the checkout against that base, or against where
 * the branch began once the session left it (`keepsSessionBase`), and sends
 * the agent back while a check fails (`stopDecision`). The input is the
 * hook's JSON on stdin; state lives in the Git folder, one file per session,
 * so nothing lands in the project.
 */

export const hookUsage = "Usage: tesota hook claude-code <session-start|stop> [--cap <n>]\n";

const help = `${hookUsage}
Claude Code's hooks, as the Tesota plugin installs them. session-start
records the commit HEAD names as the session's base. stop verifies the
checkout against it, or, once the session switched branches or the base
left HEAD's history, against the commit the branch started from, when it changed since the last verification or that
verification failed, and sends the agent back to work while a check fails,
at most --cap times in a row (default 3). Any other outcome lets it finish; a receipt with findings for a
reviewer, or one Tesota could not write, is shown to the user.

Reads the hook's JSON on stdin. Exit codes: 0 the hook ran, its decision on
stdout as Claude Code reads it; 1 the input could not be read; 2 usage error.
`;

const defaultCap = 3;
/** How much of the receipt the agent reads when it is sent back; the file holds all of it. */
const reasonLimit = 6000;

interface HookInput { readonly sessionId: string; readonly cwd: string | undefined; readonly continuing: boolean }

/** A session's state: its base and the ref `HEAD` named then, the blocks in a row, and the last verification's fingerprint and exit. */
interface SessionState { readonly base: string; readonly ref: string; readonly blocks: number; readonly fingerprint?: string; readonly exit?: number }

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
    if (typeof base !== "string" || typeof ref !== "string" || typeof blocks !== "number" || !Number.isInteger(blocks) || blocks < 0) return undefined;
    return { base, ref, blocks, ...typeof fingerprint === "string" ? { fingerprint } : {}, ...typeof exit === "number" ? { exit } : {} };
  } catch { return undefined; }
}

/** The ref `HEAD` names, such as `refs/heads/main`; `HEAD` when it is detached. */
async function headRef(root: string): Promise<string | undefined> {
  return (await git(root, ["rev-parse", "--symbolic-full-name", "HEAD"]))?.trim() || undefined;
}

/**
 * Where the branch `ref` names began: the parent of the oldest commit on
 * `HEAD`'s first-parent history that no other branch, tag or remote ref
 * holds, the branch's upstream aside; `HEAD` itself when another ref holds
 * it. Undefined when Git can't tell, or the branch shares no commit with
 * another ref.
 */
async function forkPoint(root: string, ref: string): Promise<string | undefined> {
  const upstream = ref.startsWith("refs/heads/") ? (await git(root, ["rev-parse", "--symbolic-full-name", "@{upstream}"]))?.trim() : undefined;
  const refs = await git(root, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"]);
  if (refs === undefined) return undefined;
  const others = refs.split("\n").filter((name) => name !== "" && name !== ref && name !== upstream);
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
 * (`keepsSessionBase`); otherwise where the branch began (`forkPoint`), or
 * the session's base when Git can't tell.
 */
async function sessionBase(root: string, state: SessionState, ref: string): Promise<string> {
  const ancestor = await git(root, ["merge-base", "--is-ancestor", state.base, "HEAD"]);
  if (keepsSessionBase(ref === state.ref, ancestor !== undefined)) return state.base;
  return await forkPoint(root, ref) ?? state.base;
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

/** Where a session's state and receipt live, and how to save the state. */
interface SessionFiles { readonly folder: string; readonly state: string; readonly receipt: string }

function saveState(files: SessionFiles, state: SessionState): void {
  mkdirSync(files.folder, { recursive: true });
  writeFileSync(files.state, `${JSON.stringify(state)}\n`);
}

/**
 * How verification ends for the checkout as it stands: the last result when
 * nothing changed since (`fingerprint`) and it didn't fail
 * (`reusesVerification`), otherwise a new run, whose receipt is saved for the
 * agent and the user.
 */
async function verification(root: string, base: string, current: string | undefined, state: SessionState | undefined, files: SessionFiles,
  signal: AbortSignal | undefined): Promise<{ readonly exit: number; readonly markdown: string; readonly problem: string }> {
  if (current !== undefined && state?.exit !== undefined && reusesVerification(current === state.fingerprint, state.exit)) {
    let markdown = "";
    try { markdown = readFileSync(files.receipt, "utf8"); } catch { /* the receipt went away; the result stands */ }
    return { exit: state.exit, markdown, problem: "" };
  }
  let markdown = "";
  let problem = "";
  const exit = await verifyCommand(["--base", base], root, { out: (text) => { markdown += text; }, error: (text) => { problem += text; } }, signal);
  if (markdown !== "") {
    mkdirSync(files.folder, { recursive: true });
    writeFileSync(files.receipt, markdown);
  }
  return { exit, markdown, problem };
}

/** What the user reads when the agent finishes anyway: none when it verified or nothing differed. */
function finishMessage(decision: StopDecision, cap: number, exit: number, markdown: string, problem: string, receipt: string): string | undefined {
  if (decision === "give_up") {
    return `Tesota: a check still failed after the agent was sent back ${cap} times in a row, so it was let finish. Receipt: ${receipt}`;
  }
  if (exit === 4) return `Tesota: ${/Evidence standing: (\w+)/u.exec(markdown)?.[1] ?? "incomplete"}, with findings for a reviewer. Receipt: ${receipt}`;
  if (exit === 0 || problem.startsWith("Nothing differs")) return undefined;
  return `Tesota could not verify the change: ${problem.trim().split("\n").at(-1) ?? `tesota verify exited ${exit}`}`;
}

/** The Stop hook: verify against the session's base, decide (`stopDecision`), save the count, and write the decision. */
async function stopHook(root: string, head: string, ref: string, read: HookInput, cap: number, state: SessionState | undefined,
  files: SessionFiles, write: Output, signal: AbortSignal | undefined): Promise<void> {
  // A session that started before the hook was installed verifies against the commit it finds now.
  const base = state === undefined ? head : await sessionBase(root, state, ref);
  const current = await fingerprint(root, base);
  const { exit, markdown, problem } = await verification(root, base, current, state, files, signal);
  const blocks = state?.blocks ?? 0;
  const decision = stopDecision(exit, read.continuing, blocks, cap);
  saveState(files, { base, ref, blocks: stopBlocks(decision, read.continuing, blocks), ...current === undefined ? {} : { fingerprint: current }, exit });
  if (decision === "block") {
    const shown = markdown.length > reasonLimit ? `${markdown.slice(0, reasonLimit)}\n…` : markdown;
    write.out(`${JSON.stringify({ decision: "block",
      reason: `A check failed in tesota verify. Fix the change so it passes, then finish. Receipt: ${files.receipt}\n\n${shown}` })}\n`);
    return;
  }
  const message = finishMessage(decision, cap, exit, markdown, problem, files.receipt);
  if (message !== undefined) write.out(`${JSON.stringify({ systemMessage: message })}\n`);
}

/** `tesota hook` in `cwd`, reading the hook's input with `input`: writes the decision and returns the exit code. */
export async function hookCommand(args: readonly string[], cwd: string, write: Output, input: () => Promise<string>, signal?: AbortSignal): Promise<number> {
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
  const files = { folder, state: join(folder, `${read.sessionId}.json`), receipt: join(folder, `${read.sessionId}.md`) };
  const state = readState(files.state);
  if (options.event === "stop") {
    await stopHook(root, head, ref, read, options.cap, state, files, write, signal);
    return 0;
  }
  // A resumed or compacted session starts again; its base stays the commit it first started at.
  if (state === undefined) saveState(files, { base: head, ref, blocks: 0 });
  return 0;
}
