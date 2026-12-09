import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { hookCommand, logGitLimitMs, verificationLimitMs } from "../src/hook.js";
import { STOP_INVENTORY_TIME_LIMIT_MS } from "../src/settle.js";
import { hangingFilter } from "./hanging-git.js";
import { commit, folder, git, head, repository, useSettleHarness, write } from "./settle-harness.js";

useSettleHarness();

/** `tesota hook claude-code <event>` in `root` with `input` on stdin, and what it wrote. */
async function hook(root: string, input: unknown, ...args: string[]): Promise<{ code: number; out: string; error: string }> {
  let out = "";
  let error = "";
  const code = await runCli(["hook", "claude-code", ...args], root, { out: (text) => { out += text; }, error: (text) => { error += text; } },
    undefined, async () => typeof input === "string" ? input : JSON.stringify(input));
  return { code, out, error };
}

const math = (body: string): string => `export const add = (a: number, b: number): number => ${body};\n`;
const addTest = "import { expect, test } from \"bun:test\";\nimport { add } from \"./math\";\n\ntest(\"adds\", () => { expect(add(1, 2)).toBe(3); });\n";

/** A test that passes, so `bun test` passes on the base and a test failing with the change is the change's. */
const passing = "import { test } from \"bun:test\";\n\ntest(\"runs\", () => {});\n";

/** A Bun project with Git's user.email set, so a receipt names who is accountable; `bun test` passes on its base unless `tested` is false. */
function project(tested = true): string {
  const root = repository({ "math.ts": math("a - b"), "package.json": JSON.stringify({ name: "math", private: true, scripts: { test: "bun test" } }),
    ...tested ? { "base.test.ts": passing } : {} });
  git(root, "config", "user.email", "dev@example.com");
  return root;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/**
 * `pid` and the running processes above it that this test started, nearest first, up to this test's own process.
 * Only Windows needs them: elsewhere a stop ends the check's whole process group.
 */
function lineage(pid: number): number[] {
  if (process.platform !== "win32") return [pid];
  const since = performance.timeOrigin;
  const table = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { " +
    "\"$($_.ProcessId) $($_.ParentProcessId) $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())\" }"], { encoding: "utf8" });
  const processes = new Map(table.trim().split(/\r?\n/u).map((line) => {
    const [id = 0, parent = 0, created = 0] = line.trim().split(" ").map(Number);
    return [id, { parent, created }] as const;
  }));
  const chain: number[] = [];
  // A process's parent id can name a later, unrelated process once the parent has ended: only one started after this test's worker counts.
  for (let id = pid, entry = processes.get(id); entry !== undefined && id !== process.pid && entry.created >= since && !chain.includes(id);
    id = entry.parent, entry = processes.get(id)) chain.push(id);
  return chain;
}

/** The receipt's path as the hook prints it: Git gives the repository's long path, where a temporary folder can be a short 8.3 one. */
const receiptPath = (root: string): string => join(realpathSync.native(root), ".git", "tesota", "claude-code", "s-1.md");

/** The records the Stop hook appended to its log, oldest first. */
function stops(root: string): Record<string, unknown>[] {
  return readFileSync(join(root, ".git", "tesota", "claude-code", "stops.jsonl"), "utf8").trim().split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const outcomes = (root: string): unknown[] => stops(root).map(({ outcome }) => outcome);

const session = (root: string, stopHookActive = false) => ({ session_id: "s-1", cwd: root, hook_event_name: "Stop", stop_hook_active: stopHookActive });

it("sends the agent back while a check fails, three times in a row, then lets it finish and says so", async () => {
  const root = project();
  expect(await hook(root, { session_id: "s-1", cwd: root, hook_event_name: "SessionStart" }, "session-start")).toEqual({ code: 0, out: "", error: "" });
  write(root, { "math.ts": math("a * b"), "math.test.ts": addTest });
  const first = await hook(root, session(root), "stop");
  expect(first.code).toBe(0);
  const decision = JSON.parse(first.out) as { decision: string; reason: string };
  expect(decision.decision).toBe("block");
  expect(decision.reason).toContain("A check failed");
  const receipt = /Receipt: (.+)/u.exec(decision.reason)?.[1] ?? "";
  expect(readFileSync(receipt, "utf8")).toContain("## Tesota receipt");
  // A failure is verified again at each stop; it still fails, so the agent is sent back.
  for (let k = 0; k < 2; k++) expect(JSON.parse((await hook(root, session(root, true), "stop")).out)).toMatchObject({ decision: "block" });
  const gaveUp = JSON.parse((await hook(root, session(root, true), "stop")).out) as { systemMessage: string; decision?: string };
  expect(gaveUp.decision).toBeUndefined();
  expect(gaveUp.systemMessage).toContain("3 times in a row");
  // A stop no hook forced, as after the user's next message, counts from none.
  const started = Date.now();
  expect(JSON.parse((await hook(root, session(root), "stop")).out)).toMatchObject({ decision: "block" });
  const logged = stops(root);
  expect(logged.map(({ outcome, blocks }) => [outcome, blocks])).toEqual([["sent_back", 1], ["sent_back", 2], ["sent_back", 3], ["gave_up", 0], ["sent_back", 1]]);
  const last = logged.at(-1) ?? {};
  expect(last).toMatchObject({ sessionId: "s-1", changedFiles: 2, onlyOther: false });
  // A local time with its offset from UTC, taken when the stop ran.
  expect(last["timestamp"]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/u);
  expect(Date.parse(String(last["timestamp"]))).toBeGreaterThanOrEqual(started - 1);
  expect(Date.parse(String(last["timestamp"]))).toBeLessThanOrEqual(Date.now());
  expect(Number.isInteger(last["durationMs"])).toBe(true);
  expect(last["durationMs"]).toBeGreaterThan(0);
  expect(last["durationMs"]).toBeLessThanOrEqual(Date.now() - started);
}, 120_000);

it("verifies again after a failure, so a fix outside the change lets the agent finish", async () => {
  const root = repository({ "math.ts": math("a + b"), ".gitignore": "ready.txt\n", "base.test.ts": passing,
    "package.json": JSON.stringify({ name: "math", private: true, scripts: { test: "bun test" } }) });
  git(root, "config", "user.email", "dev@example.com");
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  const needsReady = "import { existsSync } from \"node:fs\";\nimport { expect, test } from \"bun:test\";\n\n" +
    "test(\"finds ready.txt\", () => { expect(existsSync(\"ready.txt\")).toBe(true); });\n";
  write(root, { "math.test.ts": addTest, "ready.test.ts": needsReady });
  expect(JSON.parse((await hook(root, session(root), "stop")).out)).toMatchObject({ decision: "block" });
  // Outside the change: Git ignores ready.txt, so the change is the same as at the failed verification.
  write(root, { "ready.txt": "" });
  const second = await hook(root, session(root, true), "stop");
  expect(second.code).toBe(0);
  expect(second.out).not.toContain("\"decision\"");
  expect(second.out).not.toContain("still failed");
}, 120_000);

it("lets the agent finish when a check fails on the base too, tells the user, and doesn't verify the same change again", async () => {
  // `bun test` fails with no test file, on the base as with the change, and writes no report to tell which tests fail.
  const root = project(false);
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "notes.md": "# Notes\n" });
  const first = await hook(root, session(root), "stop");
  const shown = JSON.parse(first.out) as { decision?: string; systemMessage?: string };
  expect(shown.decision).toBeUndefined();
  const receipt = receiptPath(root);
  expect(shown.systemMessage).toContain(receipt);
  expect(readFileSync(receipt, "utf8")).toContain("## Tesota receipt");
  const written = statSync(receipt).mtimeMs;
  expect(JSON.parse((await hook(root, session(root), "stop")).out)).toMatchObject({ systemMessage: shown.systemMessage });
  expect(statSync(receipt).mtimeMs).toBe(written);
  // Markdown is in no programming language: the receipt counts its lines as other.
  expect(stops(root).map(({ outcome, changedFiles, onlyOther }) => [outcome, changedFiles, onlyOther]))
    .toEqual([["let_finish", 1, true], ["reused", 1, true]]);
}, 120_000);

it("stops verifying at its time limit, lets the agent finish unverified, and verifies again at the next stop", async () => {
  const pid = join(folder(), "pid").replaceAll("\\", "/");
  const root = repository({ "math.ts": math("a + b"), "package.json": JSON.stringify({ name: "math", private: true,
    scripts: { test: `node -e "require('node:fs').writeFileSync('${pid}', process.pid + ' ' + process.ppid); setTimeout(function(){}, 600000)"` } }) });
  git(root, "config", "user.email", "dev@example.com");
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("b + a") });
  const limit = 10_000;
  const receipt = receiptPath(root);
  const left: number[] = [];
  const stop = async (): Promise<{ decision?: string; systemMessage?: string }> => {
    let out = "";
    const begun = performance.now();
    const code = await hookCommand(["claude-code", "stop"], root, { out: (text) => { out += text; }, error: () => undefined },
      async () => JSON.stringify(session(root)), undefined, limit);
    expect(code).toBe(0);
    // The check was still running at the limit; the stop then settles within its own bounds: the inventory's limit and a margin.
    expect(existsSync(pid)).toBe(true);
    left.push(...lineage(Number(readFileSync(pid, "utf8").split(" ")[0])));
    rmSync(pid);
    expect(performance.now() - begun).toBeLessThan(limit + STOP_INVENTORY_TIME_LIMIT_MS + 15_000);
    return JSON.parse(out) as { decision?: string; systemMessage?: string };
  };
  try {
    const first = await stop();
    expect(first.decision).toBeUndefined();
    expect(first.systemMessage).toContain(receipt);
    const written = statSync(receipt).mtimeMs;
    // The same change: a verification that didn't finish is never reused, so the check runs again.
    const second = await stop();
    expect(second.decision).toBeUndefined();
    expect(second.systemMessage).toContain(receipt);
    expect(statSync(receipt).mtimeMs).not.toBe(written);
    expect(outcomes(root)).toEqual(["not_verified", "not_verified"]);
  } finally {
    // Under Node, which has no Windows job, a stop reaches only the process tree whose parents Git's bash kept:
    // the check, the shell npm started it in, npm and the bash that ran npm outlive it, working in the folder.
    if (existsSync(pid)) left.push(...lineage(Number(readFileSync(pid, "utf8").split(" ")[0])));
    for (const id of left) { try { process.kill(id, "SIGKILL"); } catch { /* gone */ } }
    for (const end = Date.now() + 10_000; left.some(alive) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
    // Windows can release a process's working folder a little after it has ended; Node 24.15's `rmSync` ignores `maxRetries`.
    await rm(root, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
}, 120_000);

it("lets the agent finish silently once the change verifies, and when nothing changed", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  expect(await hook(root, session(root), "stop")).toEqual({ code: 0, out: "", error: "" });
  write(root, { "math.ts": math("a + b"), "math.test.ts": addTest });
  expect(await hook(root, session(root), "stop")).toEqual({ code: 0, out: "", error: "" });
  const receipt = join(root, ".git", "tesota", "claude-code", "s-1.md");
  const written = statSync(receipt).mtimeMs;
  // Nothing changed since a verification that didn't fail: it reuses the result instead of verifying again.
  expect(await hook(root, session(root), "stop")).toEqual({ code: 0, out: "", error: "" });
  expect(statSync(receipt).mtimeMs).toBe(written);
  expect(stops(root).map(({ outcome, changedFiles, onlyOther }) => [outcome, changedFiles, onlyOther])).toEqual([["nothing_to_verify", 0, false],
    ["passed", 2, false], ["reused", 2, false]]);
}, 120_000);

it("keeps the session's first base when the session starts again, as on resume or compaction", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("a * b"), "math.test.ts": addTest });
  git(root, "add", "-A");
  git(root, "-c", "user.name=t", "commit", "-qm", "the agent's commit");
  await hook(root, { session_id: "s-1", cwd: root, source: "resume" }, "session-start");
  // The committed change still differs from the base the session started at, so its failing test sends the agent back.
  expect(JSON.parse((await hook(root, session(root), "stop")).out)).toMatchObject({ decision: "block" });
}, 120_000);

it("verifies a branch the session switched to against the commit that branch started from", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  // Someone else's branch, with a commit the session's first commit lacks.
  git(root, "checkout", "-q", "-b", "other");
  write(root, { "other.ts": "export const other = 1;\n" });
  commit(root, "other work");
  const forked = head(root);
  git(root, "checkout", "-q", "-b", "topic");
  write(root, { "notes.md": "# Notes\n" });
  commit(root, "the session's change");
  await hook(root, session(root), "stop");
  const receipt = readFileSync(join(root, ".git", "tesota", "claude-code", "s-1.md"), "utf8");
  expect(receipt).toContain(`changes from \`${forked.slice(0, 12)}\``);
  expect(receipt).not.toContain("other.ts");
}, 120_000);

/** A bare repository beside `root`, as its remote `origin`. */
function withOrigin(root: string): void {
  const remote = folder();
  git(remote, "init", "-q", "--bare");
  git(root, "remote", "add", "origin", remote);
}

/** The base the session's receipt names. */
function receiptBase(root: string): string {
  return /changes from `([0-9a-f]+)`/u.exec(readFileSync(join(root, ".git", "tesota", "claude-code", "s-1.md"), "utf8"))?.[1] ?? "";
}

it.each(["simple", "upstream"])("verifies a branch made from a remote branch, with no local branch of that name, against the commit it started from (push.default %s)", async (pushDefault) => {
  const root = project();
  withOrigin(root);
  git(root, "config", "push.default", pushDefault);
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  git(root, "checkout", "-q", "-b", "dev");
  write(root, { "other.ts": "export const other = 1;\n" });
  commit(root, "dev's work");
  const forked = head(root);
  git(root, "push", "-q", "origin", "dev");
  git(root, "checkout", "-q", "-");
  git(root, "branch", "-q", "-D", "dev");
  // As `git switch -c feat origin/dev` does, the branch's upstream is origin/dev.
  git(root, "checkout", "-q", "-b", "feat", "origin/dev");
  write(root, { "notes.md": "# Notes\n" });
  commit(root, "the session's change");
  await hook(root, session(root), "stop");
  expect(receiptBase(root)).toBe(forked.slice(0, 12));
}, 120_000);

it.each([["simple", ["-u", "origin", "topic"]], ["simple", ["origin", "topic"]], ["nothing", ["origin", "topic"]]])(
  "keeps the session's commits in the change after the branch is pushed to its own remote branch (push.default %s, git push %j)",
  async (pushDefault, push) => {
  const root = project();
  withOrigin(root);
  git(root, "config", "push.default", pushDefault);
  const started = head(root);
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  git(root, "checkout", "-q", "-b", "topic");
  write(root, { "notes.md": "# Notes\n" });
  commit(root, "the session's change");
  git(root, "push", "-q", ...push);
  await hook(root, session(root), "stop");
  expect(receiptBase(root)).toBe(started.slice(0, 12));
}, 120_000);

it("verifies against where the branch now starts after a rebase drops the session's base from its history", async () => {
  const root = project();
  const first = head(root);
  git(root, "checkout", "-q", "-b", "dev");
  write(root, { "other.ts": "export const other = 1;\n" });
  commit(root, "dev's work");
  const onto = head(root);
  git(root, "checkout", "-q", "-b", "topic", first);
  write(root, { "notes.md": "# Notes\n" });
  commit(root, "work before the session");
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "notes.md": "# Notes, again\n" });
  commit(root, "the session's change");
  git(root, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "dev");
  await hook(root, session(root), "stop");
  expect(receiptBase(root)).toBe(onto.slice(0, 12));
}, 120_000);

it("doesn't verify, and says so, when no other ref shows where the branch started", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  // The only branch, renamed: every commit is the branch's own, so nothing shows where it began.
  git(root, "branch", "-q", "-m", "renamed");
  write(root, { "notes.md": "# Notes\n" });
  commit(root, "the session's change");
  const { code, out } = await hook(root, session(root), "stop");
  expect(code).toBe(0);
  const shown = JSON.parse(out) as { decision?: string; systemMessage?: string };
  expect(shown.decision).toBeUndefined();
  expect(shown.systemMessage).toMatch(/\S$/u);
  expect(existsSync(join(root, ".git", "tesota", "claude-code", "s-1.md"))).toBe(false);
  // Without a base nothing shows what changed.
  expect(stops(root)).toMatchObject([{ outcome: "nothing_to_verify", changedFiles: null, onlyOther: null, blocks: 0 }]);
}, 120_000);

it("tells the user, without blocking, when it could not verify", async () => {
  const root = repository({ "math.ts": math("a - b") });
  git(root, "config", "user.email", "");
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("a + b") });
  const { code, out } = await hook(root, session(root), "stop");
  expect(code).toBe(0);
  // tesota verify exits 3 here; the user reads why, never an empty reason.
  expect((JSON.parse(out) as { systemMessage: string }).systemMessage).toMatch(/could not verify the change: \S/u);
  expect(outcomes(root)).toEqual(["could_not_verify"]);
}, 120_000);

it("still decides and saves the session's state when its log cannot be written", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("a * b"), "math.test.ts": addTest });
  // A folder where the log goes: appending to it fails on every system.
  mkdirSync(join(root, ".git", "tesota", "claude-code", "stops.jsonl"));
  const { code, out, error } = await hook(root, session(root), "stop");
  expect([code, error]).toEqual([0, ""]);
  expect(JSON.parse(out)).toMatchObject({ decision: "block" });
  expect(JSON.parse(readFileSync(join(root, ".git", "tesota", "claude-code", "s-1.json"), "utf8"))).toMatchObject({ blocks: 1 });
}, 120_000);

it("logs a stop whose log can't read Git in time, counting the wait in its duration", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  // The same size as the base's math.ts, so Git must read it, through the filter, to list it.
  write(root, { "math.ts": math("a * b"), "math.test.ts": addTest });
  let hanging: ReturnType<typeof hangingFilter> | undefined;
  let decided = 0;
  try {
    const begun = performance.now();
    // Git hangs only once the decision is written, when the log reads what changed.
    const code = await hookCommand(["claude-code", "stop"], root, { out: () => {
      decided = performance.now() - begun;
      hanging = hangingFilter(root, "math.ts filter=hang\n");
    }, error: () => undefined }, async () => JSON.stringify(session(root)));
    expect(code).toBe(0);
    expect(hanging).toBeDefined();
    expect(performance.now() - begun - decided).toBeLessThan(logGitLimitMs + 10_000);
    const [logged] = stops(root);
    expect(logged).toMatchObject({ outcome: "sent_back", changedFiles: null, onlyOther: null, blocks: 1 });
    expect(Number(logged?.["durationMs"])).toBeGreaterThanOrEqual(Math.floor(decided) + logGitLimitMs);
  } finally {
    hanging?.release();
    const pids = hanging === undefined || !existsSync(hanging.pids) ? [] : JSON.parse(readFileSync(hanging.pids, "utf8")) as number[];
    for (const end = Date.now() + 10_000; pids.some(alive) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
  }
}, 120_000);

it("names how verification ended when it stopped without saying why", async () => {
  const root = project();
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("a + b") });
  // The hook's own process is stopped before verification starts: tesota verify exits 130 and prints no reason.
  const stopped = new AbortController();
  stopped.abort();
  let out = "";
  expect(await hookCommand(["claude-code", "stop"], root, { out: (text) => { out += text; }, error: () => undefined },
    async () => JSON.stringify(session(root)), stopped.signal)).toBe(0);
  const { systemMessage } = JSON.parse(out) as { systemMessage: string };
  expect(systemMessage).toMatch(/interrupted/u);
  expect(systemMessage).not.toContain("could not verify");
  expect(outcomes(root)).toEqual(["interrupted"]);
}, 120_000);

it("refuses input it cannot trust, as a hook failure that blocks nothing", async () => {
  const root = project();
  for (const input of ["not json", { cwd: root }, { session_id: "../escape", cwd: root }, { session_id: "s-1", cwd: root, stop_hook_active: "yes" }]) {
    const { code, out, error } = await hook(root, input, "stop");
    expect([code, out]).toEqual([1, ""]);
    expect(error).toContain("tesota hook");
  }
  expect(existsSync(join(root, "..", "escape.json"))).toBe(false);
});

it.each([[[]], [["codex", "stop"]], [["claude-code"]], [["claude-code", "pre-tool-use"]], [["claude-code", "stop", "--cap", "-1"]],
  [["claude-code", "stop", "--cap", "x"]]])("rejects %j as a usage error", async (args) => {
  let error = "";
  const code = await runCli(["hook", ...args], project(), { out: () => undefined, error: (text) => { error += text; } }, undefined, async () => "{}");
  expect(code).toBe(2);
  expect(error).toContain("tesota hook claude-code <session-start|stop>");
});

it("ships the Claude Code plugin at Tesota's own version, running the hooks this command defines", () => {
  const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), path), "utf8"));
  const manifest = read("package.json") as { version: string };
  expect(read("plugin/.claude-plugin/plugin.json")).toMatchObject({ name: "tesota", version: manifest.version });
  const { hooks } = read("plugin/hooks/hooks.json") as { hooks: Record<string, { hooks: { command: string }[] }[]> };
  expect(Object.fromEntries(Object.entries(hooks).map(([event, groups]) => [event, groups.flatMap((group) => group.hooks.map(({ command }) => command))])))
    .toEqual({ SessionStart: ["tesota hook claude-code session-start"], Stop: ["tesota hook claude-code stop"] });
  // Claude Code shows a hook's statusMessage while it runs, so the user sees the stop is verifying.
  const [stop] = hooks["Stop"]?.flatMap((group) => group.hooks) ?? [];
  const { statusMessage, timeout } = stop as { statusMessage?: string; timeout?: number };
  expect(statusMessage).toContain(`${verificationLimitMs / 60_000} minutes`);
  // A minute past the limit, in which the stopped run settles and the hook reports, before Claude Code ends the hook.
  expect((timeout ?? 0) * 1000 - verificationLimitMs).toBe(60_000);
});
