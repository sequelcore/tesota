import { currentContent } from "../evidence/evidence.js";
import { git, headCommit, pathBlobs } from "../change/git.js";
import type { Subject } from "../receipt/pull-request-receipt.js";
import type { Receipt } from "../receipt/receipt.js";

/** An `origin` remote as an HTTPS URL without `.git`: `git@host:owner/repo.git` and `ssh://git@host/owner/repo` included. */
function httpsRepository(remote: string): string | undefined {
  const url = remote.trim().replace(/\.git$/u, "");
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/u.exec(url);
  if (scp !== null) return `https://${scp[1]}/${scp[2]}`;
  const parsed = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/u.exec(url);
  return parsed === null ? undefined : `https://${parsed[1]}/${parsed[2]}`;
}

/** Each of `paths`, relative to `root`, with its blob id in `commit`; a path the commit lacks is left out. */
async function commitBlobs(root: string, commit: string, paths: readonly string[]): Promise<Map<string, string> | undefined> {
  const blobs = new Map<string, string>();
  // In batches, to stay within the command line's length on Windows.
  for (let k = 0; k < paths.length; k += 200) {
    const listed = await git(root, ["-c", "core.quotePath=false", "ls-tree", "-r", "-z", commit, "--", ...paths.slice(k, k + 200)]);
    if (listed === undefined) return undefined;
    for (const item of listed.split("\0")) {
      const match = /^\S+ blob (\S+)\t(.+)$/su.exec(item);
      if (match !== null) blobs.set(match[2] ?? "", match[1] ?? "");
    }
  }
  return blobs;
}

/**
 * The files whose content in `commit` differs from what the receipt
 * records: changed from the receipt's base with no record in the receipt,
 * edited since, or changed back. Compared by blob id, so line-ending
 * conversion on checkout changes nothing.
 */
async function changedAfter(root: string, receipt: Receipt, commit: string): Promise<string[] | "unreadable"> {
  if (receipt.changed === "unreadable") return "unreadable";
  const diffed = await git(root, ["-c", "core.quotePath=false", "diff", "--name-only", "-z", "--no-renames", "--relative", receipt.base, commit]);
  if (diffed === undefined) return "unreadable";
  const recorded = new Map<string, string | null>(receipt.changed.map(({ path, blob }) => [path, blob]));
  const paths = [...new Set([...diffed.split("\0").filter((path) => path !== ""), ...recorded.keys()])].sort();
  const held = await commitBlobs(root, commit, paths);
  if (held === undefined) return "unreadable";
  return paths.filter((path) => !recorded.has(path) || (held.get(path) ?? null) !== recorded.get(path));
}

/** Those of `paths` whose content in the checkout is what the receipt records, a missing file counting as null. */
async function heldInCheckout(root: string, receipt: Receipt, paths: readonly string[]): Promise<string[]> {
  if (receipt.changed === "unreadable" || paths.length === 0) return [];
  const recorded = new Map<string, string | null>(receipt.changed.map(({ path, blob }) => [path, blob]));
  const prefix = await git(root, ["rev-parse", "--show-prefix"]);
  const checkout = prefix === undefined ? undefined : await pathBlobs(root, paths, prefix.trimEnd());
  if (checkout === undefined) return [];
  return paths.filter((path) => recorded.has(path) && checkout.get(path) === recorded.get(path));
}

/**
 * The facts `tesota verify` adds to a receipt in the project at `root`, or
 * why it cannot; `owner` is who is accountable, Git's `user.email` unless given.
 */
export async function subjectOf(root: string, receipt: Receipt, owner?: string): Promise<Subject | string> {
  const commit = await headCommit(root);
  if (commit === null) return "A receipt for a pull request describes a commit, and this project has none.";
  owner ??= (await git(root, ["config", "user.email"]))?.trim();
  if (owner === undefined || owner === "") {
    return "A receipt for a pull request names who is accountable: set Git's user.email, or pass --owner <login or email>.";
  }
  const remote = await git(root, ["remote", "get-url", "origin"]);
  const repository = remote === undefined ? undefined : httpsRepository(remote);
  const checked = [...receipt.codeEvidence.proofs.map(({ path, evidence }) => ({ name: path, evidence })),
    ...receipt.codeEvidence.tests.map(({ command, evidence }) => ({ name: command, evidence })),
    ...receipt.codeEvidence.exercises.flatMap(({ path, sourceEvidence }) => sourceEvidence === undefined ? [] : [{ name: `source exercise: ${path}`, evidence: sourceEvidence }]),
    ...(receipt.codeEvidence.models ?? []).map(({ path, evidence }) => ({ name: path, evidence }))];
  // Stale means the checkout changed after the check ran. Content not committed yet is `uncommitted`, not stale.
  const stale: string[] = [];
  for (const { name, evidence } of checked) if (!await currentContent(root, evidence)) stale.push(name);
  const after = await changedAfter(root, receipt, commit);
  return { commit, ...repository === undefined ? {} : { repository }, owner, stale, changedAfter: after,
    uncommitted: after === "unreadable" ? [] : await heldInCheckout(root, receipt, after) };
}
