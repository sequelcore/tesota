import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { checkoutRoot } from "./checkout-root.js";
import { git } from "./git.js";
import { host, provideHost } from "./host.js";
import { checksFile } from "./project-checks.js";
import { suggestChecks, type ProjectChecks } from "./projects.js";
import { receiptMarkdown, receiptStatement, subjectOf } from "./pull-request-receipt.js";
import { receiptStanding } from "./receipt.js";
import { settleDiff } from "./settle.js";
import { statementResult } from "./verification/verdict-rule.js";

/**
 * `tesota verify --base <rev>`: the receipt for the checkout as it stands
 * against `<rev>`, without an agent (`settleDiff`); project checks run only
 * as `.tesota/checks.json` declares them at the base.
 */

export const verifyUsage = "Usage: tesota verify --base <rev> [--json] [--owner <login or email>]\n";

const help = `${verifyUsage}
Verify the checkout as it stands, committed or not, against the commit <rev>,
and write the receipt: Markdown, or an in-toto Statement with --json.

Examples:
  tesota verify --base origin/main
  tesota verify --base "$(git merge-base origin/main HEAD)" --json

Exit codes: 0 completed, 1 failed, 2 usage error, 3 could not verify.
`;

/** The exit codes callers branch on. */
const exit = { completed: 0, failed: 1, usage: 2, notVerified: 3, interrupted: 130 } as const;

export interface Output { out: (text: string) => void; error: (text: string) => void }

/** The hash of `.tesota/checks.json` as committed at `base`, as `readDeclaredChecks` hashes it; none when the base has none. */
function declarationAt(root: string, base: string): string | undefined {
  const shown = spawnSync("git", ["show", `${base}:${checksFile}`], { cwd: root, encoding: "buffer" });
  return shown.status === 0 ? createHash("sha256").update(shown.stdout).digest("hex") : undefined;
}

/**
 * The checks to run: a declaration the change edited, or the base lacks, is
 * reported and not run. It loses its approval, so the reason the receipt
 * gives is this one rather than the shell's advice to trust it.
 */
function checksAtBase(cwd: string): ProjectChecks[] {
  return suggestChecks(cwd).map(({ approval, ...project }) => approval === undefined ? project
    : project.unavailable === undefined ? { ...project, approval }
      : { ...project, unavailable: `${checksFile} differs from the base; tesota verify runs declared checks only as committed at the base` });
}

type Parsed = { readonly help: true } | { readonly base: string; readonly json: boolean; readonly owner?: string };

function parsed(args: readonly string[]): Parsed | string {
  try {
    const { values } = parseArgs({ args: [...args], strict: true, allowPositionals: false,
      options: { base: { type: "string" }, json: { type: "boolean" }, owner: { type: "string" }, help: { type: "boolean", short: "h" } } });
    if (values.help === true) return { help: true };
    if (values.base === undefined || values.base.trim() === "") return "--base <rev> is required: the commit to verify the checkout against.";
    return { base: values.base, json: values.json === true, ...values.owner === undefined ? {} : { owner: values.owner } };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** `tesota verify` in `cwd`: writes the receipt and returns the exit code; `signal` stops verification. */
export async function verifyCommand(args: readonly string[], cwd: string, write: Output, signal?: AbortSignal): Promise<number> {
  const options = parsed(args);
  if (typeof options === "string") {
    write.error(`${options}\n${verifyUsage}`);
    return exit.usage;
  }
  if ("help" in options) {
    write.out(help);
    return exit.completed;
  }
  const base = (await git(cwd, ["rev-parse", "--verify", "--quiet", `${options.base}^{commit}`]))?.trim();
  if (base === undefined || base === "") {
    write.error(`${options.base} names no commit in this repository. In a shallow clone, fetch it first: git fetch origin ${options.base}\n`);
    return exit.notVerified;
  }
  const root = checkoutRoot(cwd);
  const declared = declarationAt(root, base);
  const engine = host();
  // Declared checks are trusted exactly as the base commits them, whatever this machine's own trust records.
  provideHost({ ...engine, verificationModels: () => ({}), checksTrusted: (at, hash) => at === root && hash === declared });
  try {
    const receipt = await settleDiff({ cwd, base, checks: checksAtBase(cwd), ...signal === undefined ? {} : { signal } });
    if (receipt === undefined) {
      write.error(`Nothing differs from ${options.base}, so there is nothing to verify.\n`);
      return exit.notVerified;
    }
    const subject = await subjectOf(cwd, receipt, undefined, options.owner);
    if (typeof subject === "string") {
      write.error(`${subject}\n`);
      return exit.notVerified;
    }
    const standing = receiptStanding(receipt);
    const result = statementResult(receipt.stopped !== undefined, standing);
    if (!options.json) write.out(`${receiptMarkdown(receipt, subject)}\n`);
    else if (result !== "none") write.out(`${JSON.stringify(receiptStatement(receipt, subject, new Date().toISOString(), result), null, 2)}\n`);
    else {
      // No Statement result says "incomplete" or "unverified" truthfully, so stdout stays empty and the receipt goes to stderr.
      write.error(`The receipt stands ${standing}, neither completed nor failed, so Tesota writes no Statement for it.\n\n` +
        `${receiptMarkdown(receipt, subject)}\n`);
    }
    if (signal?.aborted === true) return exit.interrupted;
    return result === "COMPLETED" ? exit.completed : result === "FAILED" ? exit.failed : exit.notVerified;
  } finally {
    provideHost(engine);
  }
}
