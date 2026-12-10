import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { runProcess } from "../lib/process.js";

const outputLimit = 16 * 1024 * 1024;

/** The Git runs given each signal that have not ended yet, for `gitStopped`. */
const running = new WeakMap<AbortSignal, Set<Promise<unknown>>>();

/**
 * Git's output in `root`; `too_large` when it passes what the gate reads,
 * undefined when Git fails or `signal` stops it. Git runs through
 * `runProcess`: past the limit, or once `signal` is aborted, Git is stopped
 * with every process it started, a hook's or a filter's, before this
 * resolves; on Windows the `git` on PATH can be a launcher, and the Git it
 * started stops with it.
 */
export async function gitOutput(root: string, args: readonly string[], input?: string,
  signal?: AbortSignal): Promise<string | "too_large" | undefined> {
  if (signal?.aborted === true) return undefined;
  const full = new AbortController();
  const chunks: Buffer[] = [];
  let size = 0;
  const run = runProcess("git", args, root, signal === undefined ? full.signal : AbortSignal.any([signal, full.signal]), undefined, undefined, {
    onStdout: (chunk) => {
      size += chunk.length;
      if (size <= outputLimit) chunks.push(chunk);
      else full.abort();
    },
    ...input === undefined ? {} : { input } });
  const runs = signal === undefined ? undefined : running.get(signal) ?? new Set();
  if (signal !== undefined && runs !== undefined) running.set(signal, runs.add(run));
  try {
    const ended = await run;
    return size > outputLimit ? "too_large" : ended.ended === "exited" && ended.exitCode === 0 ? Buffer.concat(chunks).toString("utf8") : undefined;
  } finally { runs?.delete(run); }
}

/** Resolves once every Git run given `signal` has ended, its processes stopped: abort `signal` first to stop them. */
export async function gitStopped(signal: AbortSignal): Promise<void> {
  for (let runs = running.get(signal); runs !== undefined && runs.size > 0; runs = running.get(signal)) await Promise.all(runs);
}

/** Git's output in `root`; undefined when Git fails, `signal` stops it, or its output passes what the gate reads. */
export async function git(root: string, args: readonly string[], input?: string, signal?: AbortSignal): Promise<string | undefined> {
  const output = await gitOutput(root, args, input, signal);
  return output === "too_large" ? undefined : output;
}

/** The commit `HEAD` names in the project at `root`; null before its first commit, and outside Git. */
export async function headCommit(root: string): Promise<string | null> {
  const commit = (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]))?.trim();
  return commit === undefined || commit === "" ? null : commit;
}

/** Blob IDs without writing objects, refs or the index. Git's quoted stdin paths preserve spaces, newlines and non-ASCII names. */
export async function pathBlobs(root: string, paths: readonly string[], prefix: string,
  signal?: AbortSignal): Promise<Map<string, string | null> | undefined> {
  const blobs = new Map<string, string | null>();
  const present: string[] = [];
  for (const path of paths) {
    try { await lstat(join(root, path)); present.push(path); }
    catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") return undefined;
      blobs.set(path, null);
    }
  }
  if (present.length === 0) return blobs;
  const quoted = present.map((path) => `"${[...prefix + path].map((char) => char === '"' || char === "\\" ? `\${char}`
    : char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? `\${char.charCodeAt(0).toString(8).padStart(3, "0")}` : char).join("")}"`);
  const output = await git(root, ["hash-object", "--stdin-paths"], quoted.join("\n") + "\n", signal);
  const ids = output?.trim().split(/\r?\n/u);
  if (ids?.length !== present.length) return undefined;
  for (const [k, path] of present.entries()) blobs.set(path, ids[k] ?? null);
  return blobs;
}
