import { stripVTControlCharacters } from "node:util";
import { type Evidence, proofSummary, staleEvidenceWords } from "./evidence.js";
import type { ProjectChecks } from "./projects.js";
import type { UncoveredLines } from "./proof-coverage.js";
import type { ContractStrength } from "./proof-guarantees.js";
import type { Counterexample, ModelCheck, ModelLink } from "./model-check.js";
import { modelOwnFiles } from "./model-files.js";
import type { ChangeLines, LineCount } from "./change-lines.js";
import type { TestEdit, WeakenedTest } from "./test-edits.js";
import type { CommandRun, TestExercise } from "./test-rung.js";
import type { Weakening } from "./verification-changes.js";
import type { GateVerdict } from "./verification/gate-rule.js";
import { clock } from "./operations.js";
import { checkEnd, decisions, methodStanding, pathCovered, runStanding, sourceCredit, type Standing, verdictTone } from "./verification/verdict-rule.js";

/**
 * What verification leaves the reviewer: each changed file with contracts,
 * the verdict on its proof and the evidence, bound to the content it checked;
 * how strong each contract the change added or changed is, once it proved;
 * the project's commands, such as its tests, with theirs; each changed or
 * added test's provenance and whether it notices the change; the changes that
 * may weaken the evidence; the changed files and lines no proof covers; and
 * the change in lines by category. The change is everything that differs from
 * `base`.
 */
export interface ReceiptFacts {
  readonly version: 4;
  /**
   * Why nothing was verified, when Git could not read what differs from the
   * base; on a stopped receipt, why `changed` is `unreadable`.
   */
  readonly reason?: string;
  /**
   * Why verification ended before Tesota checked everything, and which checks
   * the stop interrupted or never started; present only then. Its `changed`
   * is then an inventory of what the checkout holds, read and never checked.
   */
  readonly stopped?: string;
  /** The commit the change is measured from. */
  readonly base: string;
  /** When verification started and when the receipt settled, in ISO 8601. */
  readonly startedAt: string;
  readonly settledAt: string;
  /** The version of Tesota that verified. */
  readonly tesotaVersion: string;
  readonly proofs: readonly { readonly path: string; readonly verdict: GateVerdict; readonly evidence: Evidence }[];
  /** Each contract the change added or changed in a file that proved, with what mutation found. */
  readonly contracts: readonly ContractStrength[];
  readonly tests: readonly (CommandRun & { readonly verdict: GateVerdict })[];
  readonly exercises: readonly TestExercise[];
  /**
   * Each model whose code or own files the change touched, checked with TLC:
   * model-checked evidence, about the model and never a proof of the code.
   * Absent when the change touched no model.
   */
  readonly models?: readonly ModelResult[];
  /** TLA+ and Quint files the change touched that declare no model header, so nothing checked them. */
  readonly unheaded?: readonly string[];
  /**
   * The changes that may weaken the evidence, or why they could not be
   * checked: the change from the base is larger than verification reads
   * (`too_large`), or Git could not show it (`unreadable`).
   */
  readonly weakened: readonly Weakening[] | "too_large" | "unreadable";
  /** Changed files, relative to the project, that no proof covers. */
  readonly unverified: readonly string[];
  /** Present when every line the change added or removed is blank or only a comment, so it changed no code. */
  readonly commentsOnly?: true;
  /**
   * The changed lines of each TypeScript file that proved that no contract's
   * proof covers (`uncoveredLines`); none when `weakened` says the change
   * could not be read.
   */
  readonly uncovered: readonly UncoveredLines[];
  /**
   * Every file that differs from `base` as the checkout holds it, relative to
   * the project: the blob id Git would store for its content, or null when
   * deleted; `unreadable` when Git could not tell.
   */
  readonly changed: readonly { readonly path: string; readonly blob: string | null }[] | "unreadable";
  /** The files in `changed` in lines by category (`changeLines`); `unreadable` when Git could not show the change. */
  readonly lines: ChangeLines | "unreadable";
}

/** A project whose checks verification selected: what `suggestChecks` chose, without the local checkout that authorizes it. */
export type SelectedChecks = Omit<ProjectChecks, "approval"> & { readonly declaration?: { readonly hash: string } };

type CodeEvidence = Pick<ReceiptFacts, "proofs" | "tests" | "exercises" | "models" | "unheaded" | "unverified" | "uncovered"> & {
  /** The projects whose checks verification selected, with the declaration that supplied them, if any. */
  readonly selectedChecks: readonly SelectedChecks[];
};
type SpecificationEvidence = Pick<ReceiptFacts, "contracts" | "weakened">;

type GroupedField = "proofs" | "tests" | "exercises" | "models" | "unheaded" | "unverified" | "uncovered" | "contracts" | "weakened";
export type Receipt = Omit<ReceiptFacts, GroupedField> & {
  readonly codeEvidence: CodeEvidence;
  readonly specificationEvidence: SpecificationEvidence;
};

/** A model's check and the verdict on it (`gateVerdict`). */
export type ModelResult = ModelCheck & { readonly verdict: GateVerdict };

/**
 * How many assumptions the change added to the files a proof checked
 * (`files`, its TypeScript source and its `.dfy`): an `//@ assume` in the
 * source, or an `assume`, `{:axiom}` or lemma without a body in the `.dfy`,
 * such as each `//@ extern` adds. The proof holds only given them. None when
 * the change could not be read, which the receipt reports instead.
 */
export function addedAssumptions(files: readonly string[], weakened: ReceiptFacts["weakened"]): number {
  return typeof weakened === "string" ? 0
    : weakened.filter((change) => change.kind === "added_assume" && files.includes(change.path)).length;
}

const none: LineCount = { added: 0, removed: 0 };

/** A change of no lines. */
export const noLines: ChangeLines = { implementation: none, tests: none, other: none, binary: [], generated: [] };

/** What the checks recorded, before the receipt adds which checks it selected. */
export type CheckedEvidence = Pick<Receipt, "changed" | "lines" | "commentsOnly"> &
  { readonly codeEvidence: Omit<CodeEvidence, "selectedChecks">; readonly specificationEvidence: SpecificationEvidence };

/** The evidence of a receipt that verified nothing. */
export const noEvidence: CheckedEvidence = { codeEvidence: { proofs: [], tests: [], exercises: [], unverified: [], uncovered: [] },
  specificationEvidence: { contracts: [], weakened: [] }, changed: [], lines: noLines };

/** The receipt's records ungrouped, as `ReceiptFacts` states them. */
function facts(receipt: Receipt): ReceiptFacts {
  return { ...receipt, ...receipt.codeEvidence, ...receipt.specificationEvidence };
}

function why(evidence: Evidence): string {
  return evidence.outcome === "timed_out" ? "ran past its time limit" : evidence.outcome === "cancelled"
    ? "was stopped" : `could not run: ${evidence.output.split("\n").at(-1) ?? ""}`;
}

/** A proof that holds only given what the change trusts without proving it (`addedAssumptions`), in plain words. */
const trusting = (assumed: number): string => `trusting ${plural(assumed, "unproved part", "unproved parts")}`;

/**
 * What a proof that holds covers: LemmaScript models `number` as an exact
 * integer or real, never an IEEE 754 double, and leaves out `await` and
 * other features it does not support (LemmaScript's SPEC.md, "Not Yet
 * Supported").
 */
const proofScope = "Proved in LemmaScript's model: numbers are exact integers or reals, not floating-point, so rounding, NaN and Infinity " +
  "aren't covered; nor are await and other unsupported features";

function line(path: string, verdict: GateVerdict, evidence: Evidence, assumed: number): string {
  if (evidence.invalidated === "content_changed") return `  stale         ${path}: ${staleEvidenceWords}`;
  if (verdict === "passed") return `  proved        ${path}${assumed === 0 ? "" : `, ${trusting(assumed)} the change added`}`;
  if (verdict === "not_run") return `  NOT proved    ${path}: the proof ${why(evidence)}`;
  return `  NOT proved    ${path}: ${evidence.outcome === "vacuous" ? "Dafny verified nothing" : "an obligation fails"}`;
}

/** How many of a command's last output lines the receipt shows when it fails or is unstable; the receipt's JSON keeps the output. */
const OUTPUT_SHOWN = 20;
const OUTPUT_WIDTH = 200;

/** The end of what a failed or unstable command printed, as the receipt's indented lines. */
export function outputTail(output: string): string[] {
  const lines = stripVTControlCharacters(output).split(/\r?\n/u).map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
  return lines.slice(-OUTPUT_SHOWN).map((line) => `                | ${line.length > OUTPUT_WIDTH ? `${line.slice(0, OUTPUT_WIDTH - 1)}…` : line}`);
}

/** Why an unstable command is neither a pass nor a failure, with the tests that failed the first time when a report named them. */
const unstableWords = (failingTests: readonly string[] | undefined): string => "it failed, then passed run again alone" +
  (failingTests === undefined || failingTests.length === 0 ? "" : `; failed the first time: ${failingTests.join("; ")}`);

function commandLines({ command, declaration, verdict, evidence, failingTests, origin }: ReceiptFacts["tests"][number]): string[] {
  if (declaration !== undefined) command += ` [declared check ${declaration.index + 1}]`;
  if (evidence.invalidated === "content_changed") return [`  stale         ${command}: ${staleEvidenceWords}`];
  if (verdict === "passed") return [`  passed        ${command}`];
  if (origin?.cause === "preexisting") return [`  failed before ${command}: ${origin.reason}`];
  if (verdict === "not_run") return [`  NOT passed    ${command}: it ${why(evidence)}`];
  if (verdict === "unstable") return [`  unstable      ${command}: ${unstableWords(failingTests)}`, ...outputTail(evidence.output)];
  // Why Tesota couldn't tell whether the change causes the failure, when it couldn't.
  const unknown = origin?.cause === "unknown" ? `; ${origin.reason}` : "";
  return [`  NOT passed    ${command}: it fails${failingTests === undefined ? "" : `: ${failingTests.join("; ")}`}${unknown}`,
    ...outputTail(evidence.output)];
}

/** What was observed of a test against the base, never more: one that notices the change may still expect the wrong thing. */
const sensitivityText: Readonly<Record<TestExercise["sensitivity"], string>> = {
  fails_then_passes: "notices change", passes_on_base: "passes on base", unknown: "not checked  ",
};

/** Who set what a test expects: the change, when it added the test or changed it. */
const provenanceWords: Readonly<Record<TestExercise["provenance"], string>> = {
  added: "added by the change", changed: "changed by the change",
};

/** A test against the base, as one line of words: what it did there, then who set what it expects. */
const exerciseDetail = ({ provenance, reason }: TestExercise): string => `${reason}; ${provenanceWords[provenance]}`;

/** The change's lines by category in one row, when it changed any; a summary of the diff, not of what was verified. */
function linesRow(lines: ReceiptFacts["lines"]): string[] {
  if (lines === "unreadable") return ["  changed lines not counted: Git could not show the change, or a file could not be read"];
  const counts = (["implementation", "tests", "other"] as const).flatMap((category) => {
    const { added, removed } = lines[category];
    return added + removed === 0 ? [] : [`${category} +${added} -${removed}`];
  });
  const files = (count: number, kind: string): string[] => count === 0 ? [] : [`${count} ${kind} ${count === 1 ? "file" : "files"}`];
  const binary = files(lines.binary.length, "binary");
  return counts.length + binary.length === 0 ? []
    : [`  changed lines ${[...counts, ...binary, ...files(lines.generated.length, "generated")].join(" · ")}`];
}

/**
 * What mutation found about one contract. A survivor proved after the change,
 * so the contract does not rule that behavior out and is too weak to trust;
 * one whose equivalence did not prove may still behave the same as the
 * original, so it is never called a defect. Survivors proved to behave the
 * same are only counted.
 */
function mutationLines({ path, name, mutation }: ContractStrength): string[] {
  const tried = mutation.rejected + mutation.survived.length + mutation.inconclusive + mutation.equivalent;
  const unsettled = `${mutation.equivalent === 0 ? "" : `; ${mutation.equivalent} proved to behave the same as the code`}` +
    `${mutation.inconclusive === 0 ? "" : `; ${mutation.inconclusive} could not be decided`}`;
  if (tried === 0) return [`  contract      ${name} in ${path}: mutation found no change to try in its body`];
  if (mutation.survived.length === 0) {
    return [`  contract      ${name} in ${path}: all ${mutation.rejected} decided changes to its code fail the proof${unsettled}`];
  }
  return [`  weak contract ${name} in ${path}: ${mutation.survived.length} of ${tried} changes to its code still prove, so ` +
    `the contract does not rule them out (one may behave the same as the original)${unsettled}`,
  ...mutation.survived.map((mutant) => `                line ${mutant.line}: ${mutant.before} became ${mutant.after}`)];
}

/**
 * What an added assumption trusts without proof, in plain words read from
 * the line as written: the function an `//@ extern` or `{:axiom}` trusts, a
 * lemma left without a body, or the condition an `assume` takes as true.
 * Dafny assumes an `{:axiom}`'s postcondition "to be true without proof"
 * (Dafny Reference Manual, `{:axiom}`).
 */
function trustedWords({ annotation, function: trusted }: { readonly annotation: string; readonly function?: string }): string {
  if (annotation === "//@ pure") return `assumes ${trusted ?? "the function"} is pure`;
  if (annotation === "//@ autohavoc") return `models unsupported expressions in ${trusted ?? "the function"} as arbitrary values`;
  if (annotation === "havoc in translated body") return `uses arbitrary values in ${trusted ?? "the function"}'s translated body`;
  if (annotation === "impure function") return `models mutable state in ${trusted ?? "the function"}`;
  const named = trusted ?? /\{:axiom\}\s*([\w'?$]+)/u.exec(annotation)?.[1];
  if (named !== undefined) return `trusts ${named} without proving it`;
  if (/^\/\/@\s*extern\b/u.test(annotation)) return "trusts a function without proving it";
  const lemma = /^lemma (\S+) without a body$/u.exec(annotation)?.[1];
  if (lemma !== undefined) return `takes lemma ${lemma} as true without proving it`;
  const condition = /^(?:\/\/@\s*)?assume\s+(.+?);?$/u.exec(annotation)?.[1]?.trim();
  return condition === undefined || condition === "" ? "takes something as true without proving it"
    : `takes ${condition} as true without proving it`;
}

/**
 * What an added `//@ skip` leaves out of the proof, in plain words: the unit
 * it names, or a statement of the unit that holds it. LemmaScript omits
 * either from the program it generates, so nothing proves it.
 */
function skippedWords({ function: unit, statement }: { readonly function?: string; readonly statement?: true }): string {
  if (unit === undefined) return statement === true ? "leaves a statement out of the proof" : "leaves something out of the proof";
  return statement === true ? `leaves a statement of ${unit} out of the proof` : `leaves ${unit} out of the proof`;
}

/** What a test edit may have done to one test (`TestEdit`), in plain words. */
function testEditWords(edit: TestEdit): string {
  switch (edit.kind) {
    case "removed_assertion": return `removes ${edit.assertion}`;
    case "loosened_assertion": return `loosens ${edit.subject}.${edit.before} to .${edit.after}`;
    case "dropped_not": return `drops the not of ${edit.subject}.${edit.before}, now .${edit.after}`;
    case "changed_assertion": return `changes ${edit.before} to ${edit.after}`;
    case "skipped": return `skips it (${edit.marker})`;
    case "focused": return `focuses it (${edit.marker}), so the file's other tests do not run`;
    case "mocked_subject": return `mocks ${edit.module}, the module the file tests`;
    case "deleted_test": return "deletes it";
  }
}

/** How many tests a test edit's flag names, so it reads in seconds; the receipt's JSON keeps them all. */
const TESTS_SHOWN = 10;

/** One line per test a test edit may weaken, up to `TESTS_SHOWN`: the test, then what the edit did to it. */
function testLines(tests: readonly WeakenedTest[]): string[] {
  const rest = tests.length - TESTS_SHOWN;
  return [...tests.slice(0, TESTS_SHOWN).map(({ test, edits }) => `${test ?? "outside any test"}: ${edits.map(testEditWords).join("; ")}`),
    ...rest > 0 ? [`and ${plural(rest, "more test", "more tests")}`] : []];
}

/** What the receipt says a test edit does when it says how it may weaken each test: a heuristic reading, never a verdict. */
const testEditHead = "edits a test file; read from the diff, a heuristic flag, not a verdict";

function weakening(change: Weakening): string[] {
  const tests = change.kind === "edited_test" ? change.tests ?? [] : [];
  const what = change.kind === "removed_contract" ? `removes or changes ${change.annotation}`
    : change.kind === "added_requires" ? `adds ${change.annotation} to a function the base had`
    : change.kind === "added_assume" ? `${trustedWords(change)} (${change.annotation})`
    : change.kind === "added_skip" ? `${skippedWords(change)} (${change.annotation})`
    : change.kind === "changed_check_script" ? `${weakeningWords[change.kind]} ${change.script}`
      : change.kind === "deleted_test" ? "deletes a test file" : tests.length > 0 ? testEditHead : "edits a test file";
  return [`  may weaken    ${change.path}: ${what}`, ...testLines(tests).map((line) => `                ${line}`)];
}

/** Which check a finding comes from. */
export type Check = "proof" | "tests" | "model" | "weakening" | "contract" | "exercise" | "coverage";

/**
 * One fact of the receipt for people, in plain words: what it asks of the
 * reviewer (`decisions`), its label, what it is about, why, and what only the
 * expanded view shows.
 */
interface Finding {
  readonly standing: Standing;
  readonly check: Check;
  /** A failure, as opposed to something weak or unproved; it only colors the finding. */
  readonly failed?: true;
  readonly label: string;
  readonly subject: string;
  readonly detail: string;
  readonly more: readonly string[];
  /** How the receipt's summary groups it with findings of the same reason; without one, by its label and detail. */
  readonly group?: FindingGroup;
  /** Said for information only, shown muted: neither a check that held nor a limit, such as a covered file no proof covers. */
  readonly muted?: true;
}

/**
 * A group of the summary: its title, with `%` for how many of `noun`
 * when it counts them, or else followed by the one finding's subject or the
 * count; the note under it, the reason its findings share; and what the
 * finding adds to the group's list of paths.
 */
interface FindingGroup {
  readonly title: string;
  readonly noun?: readonly [string, string];
  readonly note: string;
  readonly item?: string;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
const checked = (evidence: Evidence): string =>
  `Checked ${evidence.files.join(", ")} · sha256 ${evidence.contentHash.slice(0, 12)} · ${seconds(evidence.durationMs)}`;

/** What mutation found about one contract, as a finding. */
function contractFinding({ path, name, mutation }: ContractStrength): Finding {
  const tried = mutation.rejected + mutation.survived.length + mutation.inconclusive + mutation.equivalent;
  const tally = [mutation.rejected > 0 ? `${mutation.rejected} caught` : "",
    mutation.equivalent > 0 ? `${mutation.equivalent} behave the same as the code` : "",
    mutation.inconclusive > 0 ? `${mutation.inconclusive} undecided` : ""].filter((part) => part !== "").join(" · ");
  const subject = `${name} · ${path}`;
  if (tried === 0) {
    return { standing: "gap", check: "contract", label: "Contract not measured", subject, detail: "no change to its code to try", more: [] };
  }
  // Strength needs a change the proof caught; changes that behave the same or stay undecided show nothing either way.
  if (mutation.survived.length === 0 && mutation.rejected === 0) {
    return { standing: "gap", check: "contract", label: "Contract not measured", subject,
      detail: "no change tried both differs from the code and was decided", more: [`Of ${tried} changes tried: ${tally}.`] };
  }
  if (mutation.survived.length === 0) {
    return { standing: "holds", check: "contract", label: "Contract strong", subject,
      detail: `all ${plural(mutation.rejected, "change", "changes")} to its code break the proof`, more: [`Of ${tried} changes tried: ${tally}.`] };
  }
  return { standing: "decide", check: "contract", label: "Contract too weak", subject,
    detail: `${plural(mutation.survived.length, "change", "changes")} to its code still ${mutation.survived.length === 1 ? "proves" : "prove"}`,
    more: [...mutation.survived.map(({ line: at, before, after }) => `line ${at}: ${before} → ${after}`), `Of ${tried} changes tried: ${tally}.`] };
}

/**
 * How a proof or command ended (`checkEnd`, proved), from its evidence:
 * `failed` only when it ran and showed the change wrong, a gap when it
 * couldn't run, checked nothing or is stale. A model's run is not read.
 */
const evidenceEnd = (kind: "proof" | "command", evidence: Evidence): ReturnType<typeof checkEnd> =>
  checkEnd(kind, evidence.invalidated !== undefined, evidence.outcome, "not_started", false);

/** How a design model ended (`checkEnd`): `failed` only on an observed violation or a planted fault it didn't catch. */
const modelEnd = ({ evidence, run, faults }: Pick<ModelResult, "evidence" | "run" | "faults">): ReturnType<typeof checkEnd> =>
  checkEnd("model", evidence.invalidated !== undefined, evidence.outcome, run, faults.some(({ verdict }) => verdict === "passes"));

/** A command's run as a finding: passed, failing, or a gap because it did not run or is stale. */
export function commandFinding({ command, declaration, verdict, evidence, failingTests, origin }: Pick<ReceiptFacts["tests"][number],
  "command" | "declaration" | "verdict" | "evidence" | "failingTests" | "origin">): Finding {
  const more = [`Ran in ${seconds(evidence.durationMs)} · sha256 ${evidence.contentHash.slice(0, 12)}`];
  if (declaration !== undefined) more.push(`Declared check ${declaration.index + 1} · configuration sha256 ${declaration.hash.slice(0, 12)}`);
  if (evidence.invalidated === "content_changed") {
    return { standing: "gap", check: "tests", label: "Tests stale", subject: command, detail: staleEvidenceWords, more };
  }
  const end = evidenceEnd("command", evidence);
  if (end === "passed" && verdict === "passed") return { standing: "holds", check: "tests", label: "Tests pass", subject: command, detail: "", more };
  // A failure the base already had shows nothing about the change, for or against it.
  if (origin?.cause === "preexisting") {
    return { standing: "gap", check: "tests", label: "Tests failed before the change", subject: command, detail: origin.reason, more };
  }
  if (origin?.cause === "unknown") more.push(`Cause unknown: ${origin.reason}`);
  // Neither a pass nor a failure of the change: the reviewer decides whether the flaky test hides one.
  if (verdict === "unstable") {
    return { standing: "decide", check: "tests", label: "Tests unstable", subject: command, detail: unstableWords(failingTests), more };
  }
  if (end !== "failed") {
    return { standing: "gap", check: "tests", label: "Tests did not run", subject: command, detail: `it ${why(evidence)}`, more };
  }
  return { standing: "decide", check: "tests", failed: true, label: "Tests fail", subject: command,
    detail: failingTests === undefined || failingTests.length === 0 ? "the command fails"
      : `${plural(failingTests.length, "test fails", "tests fail")}: ${failingTests.join("; ")}`, more };
}

/** A counterexample as numbered steps in words, in the model's names. */
export function counterexampleSteps({ steps }: Counterexample): string[] {
  return steps.map(({ action, changes }, k) => `${k + 1}. ${action}${changes.length === 0 ? ", changing nothing" : `: ${changes.join(", ")}`}`);
}

const linkWords: Readonly<Record<ModelLink, string>> = {
  linked: "linked to the code by its trace replay", no_replay: "not linked to the code", replay_failed: "not linked to the code: its replay fails",
};

/** What a model passing establishes, in one phrase: its invariants in every reachable state, and its faults caught. */
function modelHolds({ header, states, faults }: ModelCheck): string {
  const caught = faults.filter(({ verdict }) => verdict === "caught").length;
  return `${header.invariants.join(", ")} ${header.invariants.length === 1 ? "holds" : "hold"} in all ` +
    `${plural(states, "reachable state", "reachable states")}; caught ${caught} of ${plural(faults.length, "planted fault", "planted faults")}`;
}

/** What a model declares it covers and abstracts, which fixes what it can find. */
function abstractionWords({ header }: ModelCheck): string[] {
  return [`Covers ${header.covers.map(({ path, names }) => names.length === 0 ? path : `${path} (${names.join(", ")})`).join("; ")}`,
    ...header.atomic.map((step) => `Atomic: ${step}`), ...header.omits.map((left) => `Leaves out: ${left}`)];
}

/** Why a model's check did not finish or could not run, from how it ended. */
function modelWhy({ run, problems, evidence }: ModelCheck): string {
  if (run === "timed_out") return "TLC ran past its time limit";
  if (run === "cancelled") return "the check was stopped";
  const lines = evidence.output.trim().split(/\r?\n/u);
  // A run that did not start says why first; TLC reports an error before its closing lines.
  return problems[0] ?? (run === "not_started" ? lines[0] : lines.find((line) => /^Error: |error:/iu.test(line)) ?? lines.at(-1)) ?? "";
}

/** The planted faults that pass or could not be checked, which make a passing model too weak to trust. */
function failingFaults({ faults }: ModelCheck): string {
  const failing = faults.filter(({ verdict }) => verdict === "passes" || verdict === "broken");
  return failing.length === 0 ? "no planted fault shows it can fail"
    : `${failing.map(({ path, verdict }) => `${path} ${verdict === "passes" ? "passes" : "could not be checked"}`).join(", ")}`;
}

/** Whether a model may no longer describe its code, as a gap; nothing when it is current. */
function stalenessFindings({ path, staleness, stale, header }: ModelCheck): Finding[] {
  if (staleness === "current") return [];
  if (staleness === "possibly_stale") {
    return [{ standing: "gap", check: "model", label: "Model possibly stale", subject: path,
      detail: `${stale.join(", ")} changed since ${header.confirmed?.slice(0, 12) ?? ""}, the commit it was confirmed against`, more: [] }];
  }
  return [{ standing: "gap", check: "model", label: "Model staleness unknown", subject: path,
    detail: header.confirmed === undefined ? "its header names no confirmed commit" : `commit ${header.confirmed} is not in the repository`, more: [] }];
}

/** A model's check as its main finding: model-checked, not checked, failing, too weak, or unreadable to TLC. */
export function modelFinding(model: ModelResult): Finding {
  const { path, verdict, counterexample, faults, writtenWithCode } = model;
  const more = [...abstractionWords(model), ...faults.map((fault) => fault.deadlockRetry === undefined
    ? `Fault ${fault.path} (${fault.description}): ${fault.verdict}`
    : `fault ${fault.path} deadlocked without breaking ${model.header.invariants.join(", ")}; checked again without the deadlock check, ${
      fault.verdict === "caught" ? "a declared property broke: caught"
        : fault.verdict === "passes" ? "declared properties hold: too weak for this fault"
          : `${fault.deadlockRetry}: not checked`}`),
    checked(model.evidence)];
  if (verdict === "passed") {
    return { standing: "holds", check: "model", label: writtenWithCode ? "Model-checked, written with the code" : "Model-checked", subject: path,
      detail: `${modelHolds(model)}; ${linkWords[model.link]}`, more };
  }
  if (verdict === "not_run") return { standing: "gap", check: "model", label: "Model not checked", subject: path, detail: modelWhy(model), more };
  // Only an observed violation or a planted fault it didn't catch fails (`modelEnd`); a model that couldn't be checked is a gap.
  if (modelEnd(model) !== "failed") {
    return { standing: "gap", check: "model", label: model.run === "passed" ? "Model too weak" : "Model not checkable", subject: path,
      detail: model.run === "passed" ? failingFaults(model) : modelWhy(model), more };
  }
  if (counterexample !== undefined) {
    return { standing: "decide", check: "model", failed: true, label: "Model fails", subject: path, detail: counterexample.violation,
      more: [...counterexampleSteps(counterexample), ...more] };
  }
  return model.run === "passed"
    ? { standing: "decide", check: "model", failed: true, label: "Model too weak", subject: path, detail: failingFaults(model), more }
    : { standing: "decide", check: "model", failed: true, label: "Model fails", subject: path, detail: modelWhy(model), more };
}

/**
 * Each model as findings: model-checked when it and every planted
 * fault behaved, marked weaker when the change wrote it with its code; a
 * decision when it fails or its faults pass; a gap when it could not be
 * checked, a fault did not finish, it may be stale, or a changed file
 * declares no header. Model-checked is about the model: the receipt says
 * whether a replay links it to the code.
 */
function modelFindings(models: readonly ModelResult[], unheaded: readonly string[]): Finding[] {
  return [...models.flatMap((model) => [modelFinding(model),
    ...model.verdict !== "passed" ? [] : model.faults.filter(({ verdict }) => verdict === "unrun").map((fault): Finding => ({ standing: "gap",
      check: "model", label: "Planted fault not checked", subject: fault.path, detail: fault.output.trim().split(/\r?\n/u).at(-1) ?? "", more: [] })),
    ...stalenessFindings(model)]),
  ...unheaded.map((path): Finding => ({ standing: "gap", check: "model", label: "Model not checked", subject: path,
    detail: "it declares no tesota-model header", more: [] }))];
}

/** A model's lines of the receipt. */
function modelLines(model: ModelResult): string[] {
  const { path, verdict, counterexample } = model;
  const abstraction = abstractionWords(model).map((words) => `                ${words}`);
  const stale = stalenessFindings(model).map(({ detail }) => `  ${model.staleness === "unknown" ? "staleness?    " : "may be stale  "}${path}: ${detail}`);
  if (verdict === "passed") {
    return [`  model-checked ${path}: ${modelHolds(model)}; ${linkWords[model.link]}${model.writtenWithCode ? "; written with the code, so weaker" : ""}`,
      ...abstraction, `                content sha256 ${model.evidence.contentHash}`, ...stale];
  }
  if (verdict === "not_run") return [`  not checked   ${path}: ${modelWhy(model)}`, ...stale];
  if (counterexample !== undefined) {
    return [`  model fails   ${path}: ${counterexample.violation}`,
      ...counterexampleSteps(counterexample).map((step) => `                ${step}`), ...abstraction, ...stale];
  }
  return [model.run === "passed" ? `  weak model    ${path}: ${failingFaults(model)}` : `  NOT checked   ${path}: ${modelWhy(model)}`, ...stale];
}

/**
 * A proof as a finding. One that holds only given parts the change trusts
 * without proving them (`assumed`) says how many, so it never reads as
 * proved outright.
 */
export function proofFinding({ path, verdict, evidence }: Pick<ReceiptFacts["proofs"][number], "path" | "verdict" | "evidence">,
  assumed = 0): Finding {
  const summary = proofSummary(evidence);
  if (verdict === "passed") {
    return { standing: "holds", check: "proof", label: assumed === 0 ? "Proved" : `Proved, ${trusting(assumed)}`,
      subject: path, detail: assumed === 0 ? summary.words : "its contracts hold only if what the change trusts is right",
      more: [checked(evidence)] };
  }
  const more = [...summary.at === undefined ? [] : [`at ${summary.at}`], checked(evidence)];
  // A proof that could not run, verified nothing or is stale shows nothing about the change: a gap (`evidenceEnd`).
  if (evidenceEnd("proof", evidence) !== "failed") {
    return { standing: "gap", check: "proof", label: evidence.invalidated === "content_changed" ? "Proof stale"
      : evidence.outcome === "vacuous" ? "Proof proved nothing" : "Proof did not run", subject: path, detail: summary.words, more };
  }
  return { standing: "decide", check: "proof", failed: true, label: "Proof fails", subject: path, detail: summary.words, more };
}

const weakeningWords: Readonly<Record<Weakening["kind"], string>> = {
  removed_contract: "removes or changes a contract line", added_requires: "adds a precondition to a function the base had",
  added_assume: "trusts something without proving it", added_skip: "leaves something out of the proof",
  deleted_test: "deletes a test file", edited_test: "edits a test",
  changed_check_script: "changes the command or selection of check script",
};

/** What the summary asks the reviewer to review for each kind of change that may weaken the evidence: a heuristic, never a confirmed weakening. */
const reviewTitles: Readonly<Record<Weakening["kind"], string>> = {
  removed_contract: "Review removed or changed contracts", added_requires: "Review added preconditions",
  added_assume: "Review added assumptions", added_skip: "Review parts left out of proofs",
  deleted_test: "Review deleted tests", edited_test: "Review test edits", changed_check_script: "Review check script changes",
};

/** A test's reason against the base (`exercise` in test-rung.ts) in fewer words, for the summary; the details keep it whole. */
const shortReasons: Readonly<Record<string, string>> = {
  "on the base it failed, but so does the base without it, and no test report says which tests fail": "Base fails too; no per-test failure report.",
};

/** A reason in fewer words when it starts with one `shortReasons` knows, whatever it adds after, such as which check ran it. */
const shortReason = (reason: string): string =>
  Object.entries(shortReasons).find(([long]) => reason.startsWith(long))?.[1] ?? reason;

/** The receipt's findings for people: everything it records, each with what it asks of the reviewer. */
export function receiptFindings(receipt: Receipt): Finding[] {
  if (receipt.stopped !== undefined) {
    return [{ standing: "decide", check: "coverage", label: "Not verified", subject: "the change",
      detail: receipt.stopped, more: [] }];
  }
  if (receipt.reason !== undefined) {
    return [{ standing: "decide", check: "coverage", label: "Not verified", subject: "the change", detail: receipt.reason, more: [] }];
  }
  return verifiedFindings(facts(receipt));
}

/** The findings of a receipt that verified; its tests decide how its unproved files are worded. */
function verifiedFindings(receipt: ReceiptFacts): Finding[] {
  const tested = receipt.tests.length > 0 && receipt.tests.every(({ verdict }) => verdict === "passed");
  const unproved = tested ? "Not proved" : "Not verified";
  const covered = coveredPaths(receipt);
  const unread = typeof receipt.weakened === "string";
  const found: Finding[] = [
    ...receipt.proofs.map((proof) => proofFinding(proof, addedAssumptions(proof.evidence.files, receipt.weakened))),
    ...receipt.proofs.flatMap(({ path, evidence }): Finding[] => [
      ...(evidence.unreadSpecifications ?? []).map(({ line, text }): Finding => ({ standing: "gap", check: "proof",
        label: "Specification not attached", subject: `${path}:${line}`, detail: text, more: ["LemmaScript did not attach this specification; the proof does not establish it."] })),
      ...evidence.proofInfo?.status === "unavailable" || evidence.proofInfo?.status === "read" && evidence.proofInfo.semanticGap !== undefined
        ? [{ standing: "gap" as const, check: "proof" as const, label: "Proof scope unavailable", subject: path,
          detail: evidence.proofInfo.status === "unavailable" ? evidence.proofInfo.reason : evidence.proofInfo.semanticGap ?? "", more: [] }] : [],
      ...evidence.proofInfo?.status !== "read" ? [] : evidence.proofInfo.trusted.map(({ name, annotation }): Finding =>
        ({ standing: "gap", check: "proof", label: "Proof abstraction", subject: `${path}#${name}`,
          detail: trustedWords({ annotation, function: name }), more: [annotation] })),
    ]),
    ...receipt.tests.map(commandFinding),
    ...modelFindings(receipt.models ?? [], receipt.unheaded ?? []),
    ...typeof receipt.weakened === "string"
      ? [{ standing: "decide" as const, check: "weakening" as const, label: "Weakening not checked", subject: "the change",
        detail: (receipt.weakened === "too_large" ? "it is too large to check for weakening" : "Git could not show it"), more: [] }]
      : receipt.weakened.map((change): Finding => {
        const detail = (change.kind === "added_assume" ? trustedWords(change)
          : change.kind === "added_skip" ? skippedWords(change)
          : change.kind === "changed_check_script" ? `${weakeningWords[change.kind]} ${change.script}` : weakeningWords[change.kind]);
        return { standing: "decide", check: "weakening", label: "May weaken the evidence", subject: change.path, detail,
          more: "annotation" in change ? [change.annotation] : change.kind === "edited_test" ? testLines(change.tests ?? []) : [],
          group: { title: `${reviewTitles[change.kind]} · %`,
            noun: ["heuristic flag", "heuristic flags"], note: "May weaken evidence; not confirmed weakening" + ".", item: `${change.path}: ${detail}` } };
      }),
    ...receipt.contracts.map(contractFinding),
    ...receipt.exercises.map((exercise): Finding => {
      const { path, sensitivity, reason } = exercise;
      const detail = exerciseDetail(exercise);
      const testFiles = ["test file", "test files"] as const;
      return sensitivity === "fails_then_passes"
        ? { standing: "holds", check: "exercise", label: "Test notices the change", subject: path, detail, more: [] }
        : sensitivity === "passes_on_base"
          ? { standing: "decide", check: "exercise", label: "Test passes on base", subject: path, detail, more: [],
            group: { title: "Test passes without the change · %", noun: testFiles, note: reason, item: path } }
          : { standing: "gap", check: "exercise", label: "Test not checked", subject: path, detail, more: [],
            group: { title: "Change sensitivity unknown · %", noun: testFiles, note: shortReason(reason), item: path } };
    }),
    ...unread && receipt.proofs.length > 0
      ? [{ standing: "gap" as const, check: "coverage" as const, label: "Coverage not checked", subject: "the changed lines",
        detail: "for the same reason", more: [] }] : [],
    ...receipt.uncovered.filter(({ lines }) => lines.length > 0).map(({ path, lines }): Finding => {
      const subject = `${path} ${lines.length === 1 && lines[0]?.[0] === lines[0]?.[1] ? "line" : "lines"} ` +
        lines.map(([start, end]) => start === end ? `${start}` : `${start}–${end}`).join(", ");
      return { standing: "gap", check: "coverage", label: unproved, subject,
        detail: (tested ? "outside any contract; the tests pass with them" : "outside any contract, and nothing checked them"), more: [],
        group: { title: "No proof covers changed lines in %", noun: ["file", "files"], note: tested ? "" : "Not checked by anything else.", item: subject } };
    }),
    // A file the standing counts as covered, tested and exercised, is no limit; the receipt still says no proof covers it.
    ...receipt.unverified.map((path): Finding => covered.has(path)
      ? { standing: "holds", check: "coverage", label: "Tested and exercised", subject: path, detail: "no proof covers it", more: [],
        muted: true, group: { title: `${path}: tested and exercised; no proof covers it`, note: "" } }
      : { standing: "gap", check: "coverage", label: unproved, subject: path,
        detail: (tested ? "no contract; the tests pass with it" : "nothing checked it"), more: [],
        group: { title: "No proof covers %", noun: ["changed file", "changed files"], note: tested ? "" : "Not checked by anything else.", item: path } }),
  ];
  // A change of comments alone leaves nothing to list; the receipt says so rather than ending empty.
  return found.length === 0 && receipt.commentsOnly === true ? [{ standing: "holds", check: "coverage",
    label: "Nothing to verify", subject: "", detail: "the changes are comments or blank lines only", more: [] }] : found;
}

/** How many of the receipt's findings need the reviewer; none makes it clean. */
export function receiptDecisions(receipt: Receipt): number {
  return decisions(receiptFindings(receipt).map(({ standing }) => standing));
}

/** The receipt's color (`verdictTone`), from its findings. */
export function receiptTone(findings: readonly Finding[]): ReturnType<typeof verdictTone> {
  return verdictTone(decisions(findings.map(({ standing }) => standing)),
    findings.some(({ standing, failed }) => standing === "decide" && failed === true), findings.filter(({ standing }) => standing === "gap").length);
}

/** Where a receipt stands (`runStanding`), in one word for every surface that shows it. */
type ReceiptStanding = ReturnType<typeof runStanding>;

/** The receipt listing no unproved file, so its findings hold every gap but those (`runStanding` weighs them per path). */
function withoutUnproved(receipt: Receipt): Receipt {
  return { ...receipt, codeEvidence: { ...receipt.codeEvidence, unverified: [] } };
}

/** One changed path of a verified receipt as `runStanding` weighs it. */
interface ChangedPath { readonly path: string; readonly proved: boolean; readonly tested: boolean; readonly exercised: boolean }

/**
 * Each path a verified receipt records as changed, never guessing for
 * verified: proved unless its `unverified` lists it or it belongs to a model
 * without a current passing check; tested when the change ran a command and
 * every one passed; exercised when a test that notices the change reads that
 * path (`sourceCredit`).
 */
function changedPaths(receipt: ReceiptFacts): ChangedPath[] {
  const tested = receipt.tests.length > 0 && receipt.tests.every(({ verdict }) => verdict === "passed");
  // Every path the receipt records as changed: the inventory, and each file it lists unproved, proved, with lines uncovered, or modeled.
  const changed = [...typeof receipt.changed === "string" ? [] : receipt.changed.map(({ path }) => path), ...receipt.unverified,
    ...receipt.proofs.map(({ path }) => path), ...receipt.uncovered.map(({ path }) => path), ...(receipt.models ?? []).map(({ path }) => path)];
  const uncheckedModelFiles = new Set((receipt.models ?? []).filter(({ verdict, evidence }) =>
    verdict !== "passed" || evidence.invalidated !== undefined).flatMap(({ path, header }) => modelOwnFiles(path, header)));
  return [...new Set(changed)].map((path) => ({ path, proved: !receipt.unverified.includes(path) && !uncheckedModelFiles.has(path), tested,
    exercised: receipt.exercises.some((exercise) => sourceCredit(exercise.sources?.includes(path) === true,
      exercise.sourceEvidence?.outcome === "passed", exercise.sourceEvidence !== undefined && exercise.sourceEvidence.invalidated === undefined)) }));
}

/** The unproved files that are covered all the same (`pathCovered`, as the standing reads them): tested and exercised. */
function coveredPaths(receipt: ReceiptFacts): ReadonlySet<string> {
  return new Set(changedPaths(receipt).filter(({ proved, tested, exercised }) => !proved && pathCovered(proved, tested, exercised))
    .map(({ path }) => path));
}

/**
 * The receipt's standing (`runStanding`, proved) from what it records: its
 * changed paths, never guessing for verified; whether anything changed, from
 * those paths, an unreadable inventory or a change of comments alone; the
 * proofs, commands and models that passed on current content; whether one ran
 * and showed the change wrong (`checkEnd`), one that couldn't be checked or
 * is stale being a gap; its other gaps, an unreadable inventory among them;
 * what needs the reviewer; and whether it stopped.
 */
export function receiptStanding(receipt: Receipt): ReceiptStanding {
  const evidence = facts(receipt);
  const { proofs, tests, models = [] } = evidence;
  const passed = [...proofs, ...tests, ...models].filter(({ verdict, evidence: run }) => verdict === "passed" && run.invalidated === undefined).length;
  const failed = [...proofs.map(({ evidence: run }) => evidenceEnd("proof", run)), ...tests.map(({ evidence: run }) => evidenceEnd("command", run)),
    ...models.map(modelEnd)].includes("failed");
  const paths = evidence.reason === undefined ? changedPaths(evidence) : [];
  // An inventory Git couldn't read is a gap: nothing shows every path it changed was covered.
  const gaps = receiptFindings(withoutUnproved(receipt)).filter(({ standing }) => standing === "gap").length + (evidence.changed === "unreadable" ? 1 : 0);
  // A change of comments alone changed lines, whatever paths the receipt names.
  return runStanding(evidence.changed === "unreadable" || paths.length > 0 || evidence.commentsOnly === true, receipt.stopped !== undefined,
    receiptDecisions(receipt), failed, passed, gaps, paths.map(({ proved }) => proved), paths.map(({ tested }) => tested),
    paths.map(({ exercised }) => exercised));
}

/** One row of the summary that names a method: what it ran on and how each run ended, never more. */
interface SummaryMethod { readonly glyph: string; readonly method: string; readonly text: string }

/** Findings of one reason as one row of the summary, every path they name kept in `items`. */
interface SummaryGroup {
  readonly glyph: string;
  readonly title: string;
  readonly note: string;
  readonly items: readonly string[];
}

/**
 * The receipt's summary, from its `details`: the counts, each method's
 * runs, then what needs review (`flags`, failed checks first among them)
 * and the verification limits.
 */
interface ReceiptSummary {
  readonly counts: string;
  readonly tone: ReturnType<typeof verdictTone>;
  readonly methods: readonly SummaryMethod[];
  /** What holds that no method row says, such as a change of comments only. */
  readonly notes: readonly SummaryGroup[];
  readonly flags: readonly SummaryGroup[];
  readonly limits: readonly SummaryGroup[];
}

const ACCEPTANCE = "Acceptance remains with the reviewer.";

/** Within each group of the summary, what most changes whether the evidence can be trusted comes first. */
const ORDER: readonly Check[] = ["proof", "tests", "model", "weakening", "contract", "exercise", "coverage"];

/** How a run of a method ended, for its row's glyph. */
type Ran = "holds" | "partly" | "failed" | "none";

/** Each way a method's row sums up its runs (`methodStanding`, proved), as its glyph. */
const standingGlyphs: Readonly<Record<ReturnType<typeof methodStanding>, string>> = { holds: "✓", partly: "◐", fails: "✗", none: "○" };

/** A method's row: ✓ only when every run of it holds outright, ◐ when some do, ✗ when one failed and none holds. */
function methodRow(method: string, runs: readonly { readonly ran: Ran; readonly text: string }[]): SummaryMethod {
  if (runs.length === 0) return { glyph: "○", method, text: "none recorded" };
  const count = (ran: Ran): number => runs.filter((run) => run.ran === ran).length;
  return { glyph: standingGlyphs[methodStanding(count("holds"), count("partly"), count("failed"), runs.length)], method,
    text: runs.map(({ text }) => text).join("; ") };
}

/** How a proof, command or model that did not hold ended (`checkEnd`), in a word or two: only a failure is ✗. */
function notHeld(end: ReturnType<typeof checkEnd>, evidence: Evidence): { readonly ran: Ran; readonly words: string } {
  if (evidence.invalidated === "content_changed") return { ran: "none", words: "stale" };
  if (end === "failed") return { ran: "failed", words: "fails" };
  if (evidence.outcome === "unstable") return { ran: "none", words: "unstable" };
  return { ran: "none", words: evidence.outcome === "vacuous" ? "verified nothing" : "did not run" };
}

/** A count of `of` in which `held` hold, said as all of them or as how many of them. */
const outOf = (held: number, of: number, one: string, many: string): string =>
  held === of ? plural(of, one, many) : `${held} of ${plural(of, one, many)}`;

function methodRows(evidence: Pick<ReceiptFacts, "proofs" | "tests" | "models" | "exercises" | "contracts" | "weakened">): SummaryMethod[] {
  const proofs = evidence.proofs.map(({ path, verdict, evidence: run }) => {
    const assumed = addedAssumptions(run.files, evidence.weakened);
    const ended = verdict === "passed" ? { ran: assumed === 0 ? "holds" as const : "partly" as const,
      words: assumed === 0 ? "" : trusting(assumed) } : notHeld(evidenceEnd("proof", run), run);
    return { ran: ended.ran, text: [path, ended.words, clock(run.durationMs)].filter((part) => part !== "").join(" · ") };
  });
  const tests = evidence.tests.map(({ command, verdict, evidence: run }) => {
    const ended = verdict === "passed" ? { ran: "holds" as const, words: "" } : notHeld(evidenceEnd("command", run), run);
    return { ran: ended.ran, text: [command, ended.words, clock(run.durationMs)].filter((part) => part !== "").join(" · ") };
  });
  // A passing model is model-checked, about the model: never proved, and its row says whether anything links it to the code.
  // Model-checked holds outright only when every planted fault ran, the change did not write the model with its code,
  // and nothing says it may be stale; otherwise its limits say why it holds less (`modelFindings`).
  const outright = (model: ModelResult): boolean => !model.writtenWithCode && stalenessFindings(model).length === 0 &&
    model.faults.every(({ verdict }) => verdict !== "unrun");
  const models = (evidence.models ?? []).map((model) => {
    const { path, verdict, link, writtenWithCode, evidence: run } = model;
    const ended = verdict === "passed" ? { ran: outright(model) ? "holds" as const : "partly" as const,
      words: `model-checked, ${linkWords[link]}${writtenWithCode ? ", written with the code" : ""}` } : notHeld(modelEnd(model), run);
    return { ran: ended.ran, text: [path, ended.ran === "none" ? "not checked" : ended.words, clock(run.durationMs)].join(" · ") };
  });
  const noticing = evidence.exercises.filter(({ sensitivity }) => sensitivity === "fails_then_passes").length;
  const strong = evidence.contracts.filter((contract) => contractFinding(contract).standing === "holds").length;
  const partly = (held: number, of: number): string => standingGlyphs[methodStanding(held, 0, 0, of)];
  return [methodRow("Tested", tests), methodRow("Proved", proofs), methodRow("Models", models),
    ...noticing === 0 ? [] : [{ glyph: partly(noticing, evidence.exercises.length), method: "Exercised",
      text: `${outOf(noticing, evidence.exercises.length, "test file", "test files")} failed on the base and passed with the change` }],
    ...strong === 0 ? [] : [{ glyph: partly(strong, evidence.contracts.length), method: "Contracts",
      text: `${outOf(strong, evidence.contracts.length, "contract", "contracts")}: every decided change broke its proof` }]];
}

function findingGlyph({ standing, failed, muted }: Finding): string {
  if (muted === true) return "·";
  if (standing === "decide") return failed === true ? "✗" : "!";
  return standing === "gap" ? "○" : "✓";
}

/** Findings of the same reason as one group each, in the order of `ORDER`, then as found. */
function grouped(findings: readonly Finding[]): SummaryGroup[] {
  const groups = new Map<string, Finding[]>();
  for (const finding of [...findings].sort((a, b) => ORDER.indexOf(a.check) - ORDER.indexOf(b.check))) {
    const key = finding.group === undefined ? `${finding.label}\n${finding.detail}` : `${finding.group.title}\n${finding.group.note}`;
    groups.set(key, [...groups.get(key) ?? [], finding]);
  }
  return [...groups.values()].map((members) => {
    const [first] = members as [Finding, ...Finding[]];
    const { group } = first;
    const n = members.length;
    const named = (title: string): string => n > 1 ? `${title} · ${n}` : first.subject === "" ? title : `${title} · ${first.subject}`;
    const title = group === undefined ? named(first.label)
      : group.noun !== undefined ? group.title.replace("%", plural(n, ...group.noun)) : group.item === undefined ? group.title : named(group.title);
    const items = group === undefined ? members.map(({ subject }) => subject).filter((subject) => subject !== "")
      : members.flatMap((member) => member.group?.item === undefined ? [] : [member.group.item]);
    return { glyph: findingGlyph(first), title, note: group?.note ?? first.detail, items };
  });
}

const counted = (n: number, one: string, many: string, none: string): string => n === 0 ? none : plural(n, one, many);

/** The summary's color (`receiptTone`): green says verified, and only a verified receipt is, so one that verified nothing is amber. */
function summaryTone(receipt: Receipt, findings: readonly Finding[]): ReturnType<typeof verdictTone> {
  const tone = receiptTone(findings);
  return tone === "success" && receiptStanding(receipt) !== "verified" ? "warning" : tone;
}

/** The receipt's summary (`ReceiptSummary`). */
export function receiptSummary(receipt: Receipt): ReceiptSummary {
  const findings = receiptFindings(receipt);
  const of = (standing: Standing): Finding[] => findings.filter((finding) => finding.standing === standing);
  const failed = of("decide").filter((finding) => finding.failed === true).length;
  const flags = of("decide").length - failed;
  return {
    counts: [...failed === 0 ? [] : [plural(failed, "failed check", "failed checks")],
      counted(flags, "review flag", "review flags", "no review flags"),
      counted(of("gap").length, "verification limit", "verification limits", "no verification limits")].join(" · ")
      .replace(/^n/u, "N"),
    tone: summaryTone(receipt, findings),
    methods: receipt.stopped === undefined ? methodRows(facts(receipt)) : methodRows({ ...noEvidence.codeEvidence, ...noEvidence.specificationEvidence }),
    notes: grouped(of("holds").filter(({ check }) => check === "coverage")),
    flags: grouped(of("decide")), limits: grouped(of("gap")),
  };
}

/** A method's rows with their names in one column, as wide as the longest name and three more. */
function methodWidth(methods: readonly SummaryMethod[]): number {
  return Math.max(...methods.map(({ method }) => method.length)) + 3;
}

/** Every fact the receipt records, one per line, as its details show them: each method's runs, each path, each reason. */
export function receiptDetailLines(receipt: Receipt): string[] {
  return [...receiptLines(receipt), `From ${receipt.base.slice(0, 12)} · Tesota ${receipt.tesotaVersion}`];
}

/**
 * The receipt as the reviewer reads it in plain text: the summary, then
 * every fact under Details. Built from `details`, apart from the Markdown,
 * so no Markdown escape is in it.
 */
export function renderReceipt(receipt: Receipt): string {
  const summary = receiptSummary(receipt);
  const width = methodWidth(summary.methods);
  const groups = (list: readonly SummaryGroup[]): string[] =>
    list.flatMap(({ glyph, title, note }) => [`${glyph} ${title}`, ...note === "" ? [] : [`  ${note}`]]);
  const found = groups([...summary.notes, ...summary.flags, ...summary.limits]);
  return ["Tesota receipt", `Evidence standing: ${receiptStanding(receipt)}`, summary.counts, "", "Code evidence",
    ...summary.methods.filter(({ method }) => method !== "Contracts").map(({ glyph, method, text }) => `${glyph} ${method.padEnd(width)}${text}`),
    ...found.length === 0 ? [] : ["", ...found],
    "", ...receiptSpecificationLines(receipt),
    "", "Details", ...receiptDetailLines(receipt), "", ACCEPTANCE].join("\n");
}

function receiptSpecificationLines(receipt: Receipt): string[] {
  const evidence = facts(receipt);
  return ["Specification evidence", ...evidence.contracts.flatMap(mutationLines),
    ...typeof evidence.weakened === "string" ? [`Weakening not checked: ${evidence.weakened}`] : evidence.weakened.flatMap(weakening)];
}

/** A stopped verification's inventory: each path it left changed, or why it could not be read. */
function leftLines(receipt: Receipt): string[] {
  return typeof receipt.changed === "string" ? [`  not read      the changed files: ${receipt.reason ?? "Git could not tell"}`]
    : receipt.changed.map(({ path, blob }) => `  left changed  ${path}${blob === null ? " (deleted)" : ""}`);
}

/** The receipt's evidence lines, as its details show them. */
function receiptLines(receipt: Receipt): string[] {
  if (receipt.stopped !== undefined) return [`  not verified  the change: ${receipt.stopped}`, ...leftLines(receipt)];
  if (receipt.reason !== undefined) return [`  not verified  the change: ${receipt.reason}`];
  const evidence = facts(receipt);
  // One row for the whole change, last: it sums up the diff, not the evidence.
  return [...verifiedLines(evidence), ...linesRow(evidence.lines)];
}

/** The lines of a receipt that verified. */
function verifiedLines(receipt: ReceiptFacts): string[] {
  const tested = receipt.tests.length > 0 && receipt.tests.every(({ verdict }) => verdict === "passed");
  const listed = [
    ...receipt.proofs.flatMap(({ path, verdict, evidence }) =>
      [line(path, verdict, evidence, addedAssumptions(evidence.files, receipt.weakened)),
        ...verdict === "passed" && evidence.invalidated === undefined ? [`                ${proofScope}`] : [],
        `                content sha256 ${evidence.contentHash}`,
        ...evidence.regenerated === undefined ? [] : [`                regenerated ${evidence.regenerated.join(", ")}: ` +
          "Tesota rewrote them to match the source; commit them with the change"]]),
    ...receipt.contracts.flatMap(mutationLines),
    ...receipt.tests.flatMap(commandLines),
    ...(receipt.models ?? []).flatMap(modelLines),
    ...(receipt.unheaded ?? []).map((path) => `  not checked   ${path}: it declares no tesota-model header, so no model check ran`),
    ...receipt.exercises.map((exercise) => `  ${sensitivityText[exercise.sensitivity]} ${exercise.path}: ${exerciseDetail(exercise)}`),
    ...receipt.weakened === "too_large"
      ? ["  not checked   weakened evidence: the change is too large to check for weakening"]
      : receipt.weakened === "unreadable"
        ? ["  not checked   weakened evidence: Git could not show the change"] : receipt.weakened.flatMap((change) => weakening(change)),
    ...typeof receipt.weakened === "string" && receipt.proofs.length > 0
      ? ["  not checked   which changed lines the proofs cover, for the same reason"] : [],
    ...receipt.uncovered.filter(({ lines }) => lines.length > 0).map(({ path, lines }) => {
      const one = lines.length === 1 && lines[0]?.[0] === lines[0]?.[1];
      const where = `${path} ${one ? "line" : "lines"} ${lines.map(([start, end]) => start === end ? `${start}` : `${start}-${end}`).join(", ")}`;
      return (tested ? `  not proved    ${where}: outside the contracts that proved; the project's commands pass with them`
        : `  not verified  ${where}: outside the contracts that proved, and no verifier covers them`);
    }),
    ...receipt.unverified.map((path) => (tested
      ? `  not proved    ${path}: no proof covers it; the project's commands pass with it`
      : `  not verified  ${path}: no verifier covers it`)),
  ];
  // A change of comments alone leaves nothing to list; the receipt says so rather than ending empty.
  const nothing = listed.length === 0 && receipt.commentsOnly === true
    ? ["  no code       nothing to verify: the changes are comments or blank lines only"] : [];
  return [...listed, ...nothing];
}
