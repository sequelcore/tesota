import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { hookCommand } from "../src/hook.js";
import { STOP_INVENTORY_TIME_LIMIT_MS } from "../src/settle.js";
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
  const receipt = /Receipt: (\S+)/u.exec(decision.reason)?.[1] ?? "";
  expect(readFileSync(receipt, "utf8")).toContain("## Tesota receipt");
  // A failure is verified again at each stop; it still fails, so the agent is sent back.
  for (let k = 0; k < 2; k++) expect(JSON.parse((await hook(root, session(root, true), "stop")).out)).toMatchObject({ decision: "block" });
  const gaveUp = JSON.parse((await hook(root, session(root, true), "stop")).out) as { systemMessage: string; decision?: string };
  expect(gaveUp.decision).toBeUndefined();
  expect(gaveUp.systemMessage).toContain("3 times in a row");
  // A stop no hook forced, as after the user's next message, counts from none.
  expect(JSON.parse((await hook(root, session(root), "stop")).out)).toMatchObject({ decision: "block" });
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
  const receipt = join(root, ".git", "tesota", "claude-code", "s-1.md");
  expect(shown.systemMessage).toContain(receipt);
  expect(readFileSync(receipt, "utf8")).toContain("## Tesota receipt");
  const written = statSync(receipt).mtimeMs;
  expect(JSON.parse((await hook(root, session(root), "stop")).out)).toMatchObject({ systemMessage: shown.systemMessage });
  expect(statSync(receipt).mtimeMs).toBe(written);
}, 120_000);

it("stops verifying at its time limit and lets the agent finish, telling the user the change is not verified", async () => {
  const pid = join(folder(), "pid").replaceAll("\\", "/");
  const root = repository({ "math.ts": math("a + b"), "package.json": JSON.stringify({ name: "math", private: true,
    scripts: { test: `node -e "require('node:fs').writeFileSync('${pid}', process.pid + ' ' + process.ppid); setTimeout(function(){}, 600000)"` } }) });
  git(root, "config", "user.email", "dev@example.com");
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("b + a") });
  const limit = 10_000;
  let out = "";
  const begun = performance.now();
  try {
    const code = await hookCommand(["claude-code", "stop"], root, { out: (text) => { out += text; }, error: () => undefined },
      async () => JSON.stringify(session(root)), undefined, limit);
    expect(code).toBe(0);
    // The check was still running at the limit; the stop then settles within its own bounds: the inventory's limit and a margin.
    expect(existsSync(pid)).toBe(true);
    expect(performance.now() - begun).toBeLessThan(limit + STOP_INVENTORY_TIME_LIMIT_MS + 15_000);
    const shown = JSON.parse(out) as { decision?: string; systemMessage?: string };
    expect(shown.decision).toBeUndefined();
    expect(shown.systemMessage).toContain(join(root, ".git", "tesota", "claude-code", "s-1.md"));
  } finally {
    // Under Node, which has no Windows job, a stop reaches only the process tree whose parents Git's bash kept:
    // the check and the shell npm started it in can outlive it, holding the folder.
    const left = existsSync(pid) ? readFileSync(pid, "utf8").split(" ").map(Number) : [];
    for (const id of left) { try { process.kill(id, "SIGKILL"); } catch { /* gone */ } }
    for (const end = Date.now() + 5_000; left.some(alive) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
    // Windows can release a stopped process's working folder a little after it ends.
    rmSync(root, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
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

it("tells the user, without blocking, when it could not verify", async () => {
  const root = repository({ "math.ts": math("a - b") });
  git(root, "config", "user.email", "");
  await hook(root, { session_id: "s-1", cwd: root }, "session-start");
  write(root, { "math.ts": math("a + b") });
  const { code, out } = await hook(root, session(root), "stop");
  expect(code).toBe(0);
  expect((JSON.parse(out) as { systemMessage: string }).systemMessage).toContain("could not verify");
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
  expect(hooks["Stop"]?.flatMap((group) => group.hooks.map((one) => (one as { statusMessage?: string }).statusMessage))).toEqual([expect.any(String)]);
});
