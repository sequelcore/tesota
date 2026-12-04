import { type Evidence, currentContent } from "./evidence.js";
import { git, headCommit } from "./git.js";
import { type Receipt, renderReceipt } from "./receipt.js";

/**
 * The receipt for a pull request (`tesota verify`): Markdown for the pull
 * request's description or a comment, or JSON for CI. The JSON is an unsigned
 * in-toto Statement shaped as the agentic process evidence proposal
 * (specified in jfrog/agentic-process-evidence)
 * names its fields; the receipt itself goes in the predicate's `custom`, the
 * place the proposal leaves for what one kind of process records.
 */

/** What the receipt is bound to: the commit it describes, its repository, and who is accountable. */
export interface Subject {
  readonly commit: string;
  /** The repository as an HTTPS URL, when its `origin` remote has one. */
  readonly repository?: string;
  readonly owner: string;
  /**
   * The proofs and design models, by path, and the commands whose checked
   * content the commit does not hold: changed or uncommitted since they ran.
   */
  readonly stale: readonly string[];
  /** The files whose content in the commit differs from what the run left (`changedAfter`), or `unreadable`. */
  readonly changedAfter: readonly string[] | "unreadable";
}

/** An `origin` remote as an HTTPS URL without `.git`: `git@host:owner/repo.git` and `ssh://git@host/owner/repo` included. */
export function httpsRepository(remote: string): string | undefined {
  const url = remote.trim().replace(/\.git$/u, "");
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/u.exec(url);
  if (scp !== null) return `https://${scp[1]}/${scp[2]}`;
  const parsed = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/u.exec(url);
  return parsed === null ? undefined : `https://${parsed[1]}/${parsed[2]}`;
}

/** Whether the commit holds the content `evidence` checked: the files hash as they did, and none differs from `HEAD`. */
async function current(root: string, evidence: Evidence): Promise<boolean> {
  if (!await currentContent(root, evidence)) return false;
  const status = await git(root, ["status", "--porcelain", "--untracked-files=all", "--", ...evidence.files]);
  return status === "";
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
 * The files whose content in `commit` differs from what the receipt's run
 * left: changed from the receipt's base with no record in the receipt,
 * edited since, or changed back. Compared by blob id, so line-ending
 * conversion on checkout changes nothing.
 */
async function changedAfter(root: string, receipt: Receipt, commit: string): Promise<string[] | "unreadable"> {
  if (receipt.changed === "unreadable") return "unreadable";
  // Before the first commit the base is the empty tree, which `hash-object` names for this repository's hash.
  const from = receipt.base ?? (await git(root, ["hash-object", "-t", "tree", "--stdin"]))?.trim();
  const diffed = from === undefined ? undefined
    : await git(root, ["-c", "core.quotePath=false", "diff", "--name-only", "-z", "--no-renames", "--relative", from, commit]);
  if (diffed === undefined) return "unreadable";
  const recorded = new Map<string, string | null>(receipt.changed.map(({ path, blob }) => [path, blob]));
  const paths = [...new Set([...diffed.split("\0").filter((path) => path !== ""), ...recorded.keys()])].sort();
  const held = await commitBlobs(root, commit, paths);
  if (held === undefined) return "unreadable";
  return paths.filter((path) => !recorded.has(path) || (held.get(path) ?? null) !== recorded.get(path));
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
  const stale: string[] = [];
  for (const { name, evidence } of checked) if (!await current(root, evidence)) stale.push(name);
  return { commit, ...repository === undefined ? {} : { repository }, owner, stale,
    changedAfter: await changedAfter(root, receipt, commit) };
}

/** The page that describes the receipt's format, the Statement's `predicateType`. */
const predicateType = "https://github.com/sequelcore/tesota/blob/main/docs/receipt-v3.md";

/** A commit as an in-toto resource descriptor, located in its repository when it has an HTTPS URL. */
function commitDescriptor(commit: string, repository: string | undefined): object {
  return { ...repository === undefined ? {} : { uri: `git+${repository}@${commit}` }, digest: { gitCommit: commit } };
}

/**
 * The receipt as an in-toto Statement about the commit, with the agentic
 * process evidence proposal's predicate fields; `result` is the process
 * result its standing states truthfully (`statementResult`). The custom
 * receipt retains requestJudgments verbatim, including text and capacity
 * omissions; those describe model context, never check evidence.
 */
export function receiptStatement(receipt: Receipt, subject: Subject, createdAt: string, result: "CANCELLED" | "COMPLETED" | "FAILED"): object {
  const models = [...new Set([...receipt.requestReview.contractComparison.runs.flatMap((run) => [run.restatedBy, run.comparedBy]),
    ...receipt.requestReview.openCases.model === undefined ? [] : [receipt.requestReview.openCases.model]].filter((model) => model !== undefined))];
  return {
    _type: "https://in-toto.io/Statement/v1",
    subject: [commitDescriptor(subject.commit, subject.repository)],
    predicateType,
    predicate: {
      providers: [{ harness: { name: "tesota", version: receipt.engine },
        ...models.length === 0 ? {} : { languageModels: models.map((model) => ({ inferenceProvider: model })) } }],
      custom: { ...receipt.base === null ? {} : { baseCommit: commitDescriptor(receipt.base, subject.repository) },
        receipt, stale: subject.stale, changedAfter: subject.changedAfter },
      result,
      owner: subject.owner,
      startTimestamp: receipt.startedAt,
      endTimestamp: receipt.settledAt,
    },
    createdAt,
    createdBy: "tesota",
  };
}

/**
 * The receipt as Markdown for a pull request: what it is bound to, the
 * evidence the commit no longer holds, the files changed after the receipt,
 * and the receipt as the operator read it, including each judge's supplied
 * and omitted request numbers, fenced so no Markdown in it renders.
 */
export function receiptMarkdown(receipt: Receipt, subject: Subject): string {
  const text = renderReceipt(receipt);
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/gu)].map(([run]) => run.length + 1)));
  const short = (commit: string): string => `\`${commit.slice(0, 12)}\``;
  return [
    "## Tesota receipt",
    "",
    `Commit ${short(subject.commit)}${receipt.base === null ? "" : `, changes from ${short(receipt.base)}`}; Tesota ${receipt.engine}; ` +
      `${receipt.startedAt} to ${receipt.settledAt}.`,
    "",
    "The receipt records observed differences. Its attribution limits and measurements are stated below; comparisons keep the request's admission base.",
    "",
    ...subject.stale.length === 0 ? [] : [`**Not this commit's content:** what these checked has changed since they ran: ` +
      `${subject.stale.map((name) => `\`${name}\``).join(", ")}. Their results below describe the earlier content.`, ""],
    ...subject.changedAfter === "unreadable"
      ? ["**Not compared:** Git could not tell which files this commit changed after the receipt.", ""]
      : subject.changedAfter.length === 0 ? [] : [`**Changed after the receipt:** this commit's content of these files ` +
        `differs from what the run left, so nothing below covers it: ${subject.changedAfter.map((path) => `\`${path}\``).join(", ")}.`, ""],
    `${fence}text`,
    text,
    fence,
    "",
    "This is check evidence, not a reviewer's acceptance.",
  ].join("\n");
}
