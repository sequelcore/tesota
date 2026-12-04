import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { git } from "./git.js";
import { historyAttributable } from "./verification/fingerprint-rule.js";

export interface HistoryFacts {
  readonly sameBranch: boolean;
  readonly descends: boolean;
  /** No commit in H..HEAD is reached by a ref's tip as recorded at admission. */
  readonly exclusive: boolean;
  readonly timely: boolean;
}
export type StartState = { readonly status: "known"; readonly head: string | null; readonly history?: HistoryFacts }
  | { readonly status: "unknown"; readonly reason: string };
/** Shared by selection and every receipt surface; missing captures cannot establish contribution. */
export function attributionResolved(base: string | null, start: StartState | undefined, end: StartState | undefined,
  repository: boolean): boolean {
  return historyAttributable(repository, start?.status === "known", end?.status === "known",
    start?.status === "known" && start.head === base, end?.status === "known" && end.head === base,
    end?.status === "known" && end.history?.sameBranch === true, end?.status === "known" && end.history?.descends === true,
    end?.status === "known" && end.history?.exclusive === true, end?.status === "known" && end.history?.timely === true);
}

export interface UnmeasuredPath { readonly path: string; readonly reason: string }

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
  const quoted = present.map((path) => `"${[...prefix + path].map((char) => char === '"' || char === "\\" ? `\\${char}`
    : char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? `\\${char.charCodeAt(0).toString(8).padStart(3, "0")}` : char).join("")}"`);
  const output = await git(root, ["hash-object", "--stdin-paths"], quoted.join("\n") + "\n", signal);
  const ids = output?.trim().split(/\r?\n/u);
  if (ids?.length !== present.length) return undefined;
  for (const [k, path] of present.entries()) blobs.set(path, ids[k] ?? null);
  return blobs;
}
