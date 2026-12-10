import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { checkoutRoot } from "../change/checkout-root.js";
import { git } from "../change/git.js";
import { checksFile } from "../checks/suites/project-checks.js";
import { suggestChecks } from "../checks/suites/projects.js";
import { receiptMarkdown, receiptStatement } from "../receipt/pull-request-receipt.js";
import { type Receipt, receiptStanding } from "../receipt/receipt.js";
import { settleDiff } from "./settle.js";
import { subjectOf } from "./subject.js";
import { statementResult, verifyExit } from "../receipt/verdict-rule.js";

/**
 * `tesota verify --base <rev>`: the receipt for the checkout as it stands
 * against `<rev>` (`settleDiff`); project checks run only
 * as `.tesota/checks.json` declares them at the base.
 */

export const verifyUsage = "Usage: tesota verify --base <rev> [--json] [--statement <file>] [--owner <login or email>]\n";

const help = `${verifyUsage}
Verify the checkout as it stands, committed or not, against the commit <rev>,
and write the receipt: Markdown, or an in-toto Statement with --json.
--statement <file> also writes the Statement to <file>, as a CI job does to
keep it beside the Markdown.

Examples:
  tesota verify --base origin/main
  tesota verify --base "$(git merge-base origin/main HEAD)" --json

Exit codes: 0 verified, 1 a check failed, 2 usage error, 3 could not verify,
4 findings for a reviewer, 130 stopped.
`;

/** The exit codes of runs that write no receipt; a receipt's own code is `verifyExit`'s. */
const exit = { completed: 0, usage: 2, notVerified: 3, interrupted: 130 } as const;

export interface Output { out: (text: string) => void; error: (text: string) => void }

/** The hash of `.tesota/checks.json` as committed at `base`, as `readDeclaredChecks` hashes it; none when the base has none. */
function declarationAt(root: string, base: string): string | undefined {
  const shown = spawnSync("git", ["show", `${base}:${checksFile}`], { cwd: root, encoding: "buffer" });
  return shown.status === 0 ? createHash("sha256").update(shown.stdout).digest("hex") : undefined;
}

type Parsed = { readonly help: true } | { readonly base: string; readonly json: boolean; readonly statement?: string; readonly owner?: string };

function parsed(args: readonly string[]): Parsed | string {
  try {
    const { values } = parseArgs({ args: [...args], strict: true, allowPositionals: false,
      options: { base: { type: "string" }, json: { type: "boolean" }, statement: { type: "string" }, owner: { type: "string" },
        help: { type: "boolean", short: "h" } } });
    if (values.help === true) return { help: true };
    if (values.base === undefined || values.base.trim() === "") return "--base <rev> is required: the commit to verify the checkout against.";
    if (values.statement?.trim() === "") return "--statement <file> needs a file to write the Statement to.";
    return { base: values.base, json: values.json === true, ...values.statement === undefined ? {} : { statement: values.statement },
      ...values.owner === undefined ? {} : { owner: values.owner } };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * `tesota verify` in `cwd`: writes the receipt and returns the exit code;
 * `signal` stops verification, and `settled` receives the receipt it wrote.
 */
export async function verifyCommand(args: readonly string[], cwd: string, write: Output, signal?: AbortSignal,
  settled?: (receipt: Receipt) => void): Promise<number> {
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
  // Declared checks run only as the base commits them: a declaration the change edited, or the base lacks, is reported and not run.
  const checks = suggestChecks(cwd, declarationAt(checkoutRoot(cwd), base));
  const receipt = await settleDiff({ cwd, base, checks, ...signal === undefined ? {} : { signal } });
  if (receipt === undefined) {
    write.error(`Nothing differs from ${options.base}, so there is nothing to verify.\n`);
    return exit.notVerified;
  }
  const subject = await subjectOf(cwd, receipt, options.owner);
  if (typeof subject === "string") {
    write.error(`${subject}\n`);
    return exit.notVerified;
  }
  const standing = receiptStanding(receipt);
  const stopped = receipt.stopped !== undefined;
  const statement = `${JSON.stringify(receiptStatement(receipt, subject, new Date().toISOString(), statementResult(stopped, standing)), null, 2)}\n`;
  // The file comes first, so a run that could not keep its Statement writes no receipt.
  if (options.statement !== undefined) {
    const file = resolve(cwd, options.statement);
    try { writeFileSync(file, statement); } catch (error) {
      write.error(`Could not write the Statement to ${file}: ${error instanceof Error ? error.message : String(error)}\n`);
      return exit.notVerified;
    }
  }
  write.out(options.json ? statement : `${receiptMarkdown(receipt, subject)}\n`);
  settled?.(receipt);
  if (signal?.aborted === true) return exit.interrupted;
  return verifyExit(stopped, standing);
}
