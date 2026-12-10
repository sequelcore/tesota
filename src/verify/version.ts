import { fileURLToPath } from "node:url";
import { inBinary } from "../lib/binary.js";
import { gitOutput } from "../change/git.js";
import manifest from "../../package.json" with { type: "json" };

/** Tesota's own checkout: the folder that holds `src/`, never the workspace Tesota works on. */
const ownFolder = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The Tesota version a receipt names: a released binary's plain version; a build
 * from source, the version plus the commit of `folder`, Tesota's own checkout,
 * and `.dirty` when it has changes, or `+unknown` when Git can't read it.
 */
async function read(version: string, from: { released: boolean; folder: string }, signal: AbortSignal): Promise<string> {
  if (from.released) return version;
  const prefix = await gitOutput(from.folder, ["rev-parse", "--show-prefix"], undefined, signal);
  const commit = typeof prefix === "string" && prefix.trim() === "" ? await gitOutput(from.folder, ["rev-parse", "--short=8", "HEAD"], undefined, signal) : undefined;
  if (typeof commit !== "string" || commit.trim() === "") return `${version}+unknown`;
  const changes = await gitOutput(from.folder, ["status", "--porcelain", "--untracked-files=all"], undefined, signal);
  return `${version}+${commit.trim()}${typeof changes !== "string" || changes.trim() !== "" ? ".dirty" : ""}`;
}

/** How long Git may take to name the commit before the version is `+unknown`, so a stalled Git can't hold up a receipt. */
const lookupLimitMs = 10_000;

export async function versionOf(version: string, from: { released: boolean; folder: string }): Promise<string> {
  // At the limit the version is `+unknown`, and the Git still running is stopped with every process it started.
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unknown = new Promise<string>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(`${version}+unknown`); }, lookupLimitMs); });
  try { return await Promise.race([read(version, from, stop.signal), unknown]); } finally { clearTimeout(timer); }
}

let named: Promise<string> | undefined;

/** The Tesota version this process names in a receipt, read once, when the first receipt needs it. */
export function tesotaVersion(): Promise<string> {
  return named ??= versionOf(manifest.version, { released: inBinary, folder: ownFolder });
}
