import { type Receipt, receiptStanding, renderReceipt } from "./receipt.js";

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
   * files the checkout no longer holds as they ran. Committing doesn't
   * change this: content not committed yet is `uncommitted`.
   */
  readonly stale: readonly string[];
  /** The files whose content in the commit differs from what verification saw (`changedAfter`), or `unreadable`. */
  readonly changedAfter: readonly string[] | "unreadable";
  /** Those of `changedAfter` the checkout still holds as verification saw them: the commit doesn't hold that change yet. */
  readonly uncommitted: readonly string[];
}

/** The page that describes the receipt's format, the Statement's `predicateType`. */
const predicateType = "https://github.com/sequelcore/tesota/blob/main/docs/receipt-v4.md";

/** A commit as an in-toto resource descriptor, located in its repository when it has an HTTPS URL. */
function commitDescriptor(commit: string, repository: string | undefined): object {
  return { ...repository === undefined ? {} : { uri: `git+${repository}@${commit}` }, digest: { gitCommit: commit } };
}

/**
 * The receipt as an in-toto Statement about the commit, with the agentic
 * process evidence proposal's predicate fields; `result` is the process
 * result its standing states truthfully (`statementResult`). The receipt
 * itself is the predicate's `custom`, beside the base commit, the evidence
 * the commit no longer holds and the files whose content in the commit
 * differs from what the receipt records.
 */
export function receiptStatement(receipt: Receipt, subject: Subject, createdAt: string, result: "CANCELLED" | "COMPLETED" | "FAILED"): object {
  return {
    _type: "https://in-toto.io/Statement/v1",
    subject: [commitDescriptor(subject.commit, subject.repository)],
    predicateType,
    predicate: {
      processType: "code-verification",
      custom: { baseCommit: commitDescriptor(receipt.base, subject.repository), receipt, standing: receiptStanding(receipt), stale: subject.stale, changedAfter: subject.changedAfter },
      result,
      owner: subject.owner,
      startTimestamp: receipt.startedAt,
      endTimestamp: receipt.settledAt,
    },
    createdAt,
    createdBy: "tesota",
  };
}

const codeList = (paths: readonly string[]): string => paths.map((path) => `\`${path}\``).join(", ");

/** The notices for files whose content in the commit isn't what verification saw, telling a change not committed yet from the rest. */
function differenceNotices(changedAfter: readonly string[], uncommitted: readonly string[]): string[] {
  const pending = new Set(uncommitted);
  const differing = changedAfter.filter((path) => !pending.has(path));
  return [
    ...uncommitted.length === 0 ? [] : [`**Not committed yet:** the checkout holds what Tesota verified in these files, ` +
      `but this commit doesn't, so nothing below covers them until the change is committed as it is: ${codeList(uncommitted)}.`, ""],
    ...differing.length === 0 ? [] : [`**Not what Tesota verified:** this commit's content of these files differs from what ` +
      `Tesota verified, so nothing below covers it: ${codeList(differing)}.`, ""],
  ];
}

/**
 * The receipt as Markdown for a pull request: what it is bound to, the
 * evidence the commit no longer holds, the files whose content in the commit
 * differs from what verification saw, those of them not committed yet, and
 * the receipt as the reviewer reads it, fenced so no Markdown in it renders.
 */
export function receiptMarkdown(receipt: Receipt, subject: Subject): string {
  const text = renderReceipt(receipt);
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/gu)].map(([run]) => run.length + 1)));
  const short = (commit: string): string => `\`${commit.slice(0, 12)}\``;
  return [
    "## Tesota receipt",
    "",
    `Commit ${short(subject.commit)}, changes from ${short(receipt.base)}; Tesota ${receipt.tesotaVersion}; ` +
      `${receipt.startedAt} to ${receipt.settledAt}.`,
    "",
    "The receipt records observed differences from the base commit.",
    "",
    ...subject.stale.length === 0 ? [] : [`**Stale evidence:** what these checked has changed since they ran: ` +
      `${subject.stale.map((name) => `\`${name}\``).join(", ")}. Their results below describe the earlier content.`, ""],
    ...subject.changedAfter === "unreadable"
      ? ["**Not compared:** Git could not tell which of this commit's files differ from what Tesota verified.", ""]
      : differenceNotices(subject.changedAfter, subject.uncommitted),
    `${fence}text`,
    text,
    fence,
    "",
    "This is check evidence, not a reviewer's acceptance.",
  ].join("\n");
}
