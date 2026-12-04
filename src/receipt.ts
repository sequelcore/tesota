import { type Evidence, proofSummary, staleEvidenceWords } from "./evidence.js";
import { inFolder, type CheckCommand } from "./projects.js";
import type { UncoveredLines } from "./proof-coverage.js";
import type { ClaimCheckRun, ContractStrength, ContractComparison, ContractReview, Restatement } from "./proof-guarantees.js";
import type { Counterexample, ModelCheck, ModelLink } from "./model-check.js";
import { modelOwnFiles } from "./model-files.js";
import type { ChangeLines, LineCount } from "./change-lines.js";
import type { TestEdit, WeakenedTest } from "./test-edits.js";
import type { CommandRun, TestExercise } from "./test-rung.js";
import type { Weakening } from "./verification-changes.js";
import { attributionResolved, type StartState, type UnmeasuredPath } from "./request-fingerprint.js";
import type { GateVerdict } from "./verification/gate-rule.js";
import { clock } from "./operations.js";
import { checkEnd, decisions, methodStanding, pathCovered, runStanding, sourceCredit, type Standing, verdictTone } from "./verification/verdict-rule.js";

/** The operator requests actually supplied to one model judgment; omissions are explicit, never silent. */
export interface RequestJudgment {
  readonly method: "open_cases" | "claimcheck";
  readonly stage: "restatement" | "comparison" | "open_cases";
  readonly model?: string;
  /** The ClaimCheck unit, or the empty string for root/global context. */
  readonly folder: string;
  readonly requests: readonly { readonly run: number; readonly text: readonly string[] }[];
  readonly omitted: readonly number[];
}

/**
 * What a run that changed files leaves the operator when it settles: each
 * changed file with contracts, the gate's verdict on its proof and the
 * evidence, bound to the content it checked; how strong each contract the
 * request added or changed is, once it proved; the project's commands, such as
 * its tests, with theirs; each changed or added test's provenance and whether
 * it notices the change; the changes that may weaken the evidence; the
 * changed files and lines no proof covers; and the change in lines by
 * category. Attribution describes what changed during the request (by
 * anyone); weakening and exercise still use its admission commit.
 */
interface ReceiptFields {
  readonly version: 3;
  /** False when the project has no Git repository, so nothing could tell which files changed or verify them. */
  readonly repository: boolean;
  /**
   * Why nothing was verified, when the project has neither a repository nor a
   * snapshot; on a stopped run, why `changed` is `unreadable`.
   */
  readonly reason?: string;
  /**
   * Why the run ended before Tesota verified anything, and which checks a stop
   * interrupted or never started; present only then. Its `changed` is then an
   * inventory of what the run left, read and never checked.
   */
  readonly stopped?: string;
  /** The commit `HEAD` named when the operator's request started; null before the first commit and outside Git. */
  readonly base: string | null;
  /** When the operator's request started and when its run settled, in ISO 8601. */
  readonly startedAt: string;
  readonly settledAt: string;
  /** The version of Tesota the run used. */
  readonly engine: string;
  readonly proofs: readonly { readonly path: string; readonly verdict: GateVerdict; readonly evidence: Evidence }[];
  /** Each contract the request added or changed in a file that proved, with what mutation and ClaimCheck found. */
  readonly contracts: readonly ContractStrength[];
  /** Which model ClaimCheck asked, or why it judged nothing; absent when no contract was there to judge. */

  readonly tests: readonly (CommandRun & { readonly verdict: GateVerdict })[];
  readonly exercises: readonly TestExercise[];
  /**
   * Each model whose code or own files the request changed, checked
   * with TLC or kept from a passing check of the same content: model-checked
   * evidence, about the model and never a proof of the code. Absent when the
   * request touched no model.
   */
  readonly models?: readonly ModelResult[];
  /** TLA+ and Quint files the request changed that declare no model header, so nothing checked them. */
  readonly unheaded?: readonly string[];
  /**
   * The changes that may weaken the evidence, or why they could not be
   * checked: the change from the base is larger than the gate reads
   * (`too_large`), or Git could not show it (`unreadable`).
   */
  readonly weakened: readonly Weakening[] | "too_large" | "unreadable";
  /** Changed files, relative to the project, that no proof covers. */
  readonly unverified: readonly string[];
  /** Present when every line the request added or removed is blank or only a comment, so it changed no code. */
  readonly commentsOnly?: true;
  /**
   * The changed lines of each TypeScript file that proved that no contract's
   * proof covers (`uncoveredLines`); none when `weakened` says the change
   * could not be read.
   */
  readonly uncovered: readonly UncoveredLines[];
  /**
   * Every file changed during the request (by anyone) as the run left it, relative to the
   * project: the blob id Git would store for its content, or null when
   * deleted; `unreadable` when Git could not tell.
   */
  readonly changed: readonly { readonly path: string; readonly blob: string | null }[] | "unreadable";
  /** The files in `changed` in lines by category (`changeLines`); `unreadable` when Git could not show the change. */
  readonly lines: ChangeLines | "unreadable";
  /** Paths dirty at the first non-reader tool whose content stayed unchanged; tests ran with them. */
  readonly inherited: readonly string[];
  /** Paths whose content was not hashed at either capture, never called unchanged. */
  readonly unmeasured: readonly UnmeasuredPath[];
  readonly startState?: StartState;
  readonly endState?: StartState;
  /**
   * `diff`: the change is everything that differs from `base`, by the
   * caller's statement (`tesota verify`), so no history attribution applies
   * and `startState` and `endState` are absent.
   */
  readonly attribution?: "diff";
}

export interface ReceiptCheckPlan {
  readonly folder: string;
  readonly projects: readonly { readonly folder: string; readonly commands: readonly CheckCommand[]; readonly declaration?: { readonly hash: string }; readonly unavailable?: string }[];
}
export type CodeEvidence = Pick<ReceiptFields, "proofs" | "tests" | "exercises" | "models" | "unheaded" | "unverified" | "uncovered"> & {
  readonly checksAtStart?: readonly ReceiptCheckPlan[];
};
export type SpecificationEvidence = Pick<ReceiptFields, "contracts" | "weakened">;

/** One case a request leaves open: the input, and the results someone could expect from it. */
export interface OpenCase {
  readonly input: string;
  readonly outcomes: readonly string[];
}

/** The open cases a model listed, with the model as `provider/id`, or why none were listed. */
export type OpenCases =
  | { readonly status: "listed"; readonly model: string; readonly cases: readonly OpenCase[] }
  | { readonly status: "not_run" | "disabled"; readonly reason: string; readonly model?: string };

export interface RequestReview {
  readonly kind: "model_opinion";
  readonly contractComparison: ContractComparison;
  readonly openCases: OpenCases;
  readonly context: readonly RequestJudgment[];
}
export interface RequestContext {
  readonly requests: readonly { readonly run: number; readonly text: readonly string[] }[];
}
type GroupedField = keyof CodeEvidence | keyof SpecificationEvidence;
export type Receipt = Omit<ReceiptFields, GroupedField> & {
  readonly codeEvidence: CodeEvidence;
  readonly specificationEvidence: SpecificationEvidence;
  readonly requestContext: RequestContext;
  readonly requestReview: RequestReview;
};
export const noRequestReview: RequestReview = { kind: "model_opinion", contractComparison: { scope: "eligible_changed_contracts",
  status: "not_run", reason: "no eligible changed contract", contracts: [], runs: [] },
  openCases: { status: "not_run", reason: "request review was not run" }, context: [] };

/** A model's check and the gate's verdict on it (`gateVerdict`). */
export type ModelResult = ModelCheck & { readonly verdict: GateVerdict };

/** Mechanical facts used while measuring/summarizing a unit; stored ReceiptUnit groups code and specification evidence. */
export type UnitEvidence = Pick<ReceiptFields, "repository" | "reason" | "base" | "proofs" | "contracts" |
  "tests" | "exercises" | "models" | "unheaded" | "weakened" | "unverified" | "commentsOnly" | "uncovered" | "changed" |
  "lines" | "inherited" | "unmeasured" | "startState" | "endState" | "attribution">;

/** Whether anything verified a unit: it is a Git repository. */
export function verified(unit: Pick<UnitEvidence, "repository">): boolean {
  return unit.repository;
}

/**
 * How many assumptions the change added to the files a proof checked
 * (`files`, its TypeScript source and its `.dfy`): an `//@ assume` in the
 * source, or an `assume`, `{:axiom}` or lemma without a body in the `.dfy`,
 * such as each `//@ extern` adds. The proof holds only given them. None when
 * the change could not be read, which the receipt reports instead.
 */
export function addedAssumptions(files: readonly string[], weakened: UnitEvidence["weakened"]): number {
  return typeof weakened === "string" ? 0
    : weakened.filter((change) => change.kind === "added_assume" && files.includes(change.path)).length;
}

/** A unit's evidence and its folder, relative to the folder Pi runs in; empty for that folder's own files. */
export type ReceiptUnit = Omit<UnitEvidence, GroupedField> & { readonly folder: string; readonly codeEvidence: CodeEvidence; readonly specificationEvidence: SpecificationEvidence };

const none: LineCount = { added: 0, removed: 0 };

/** A change of no lines. */
export const noLines: ChangeLines = { implementation: none, tests: none, other: none, binary: [], generated: [] };

/** The evidence of a unit that verified nothing. */
export const noEvidence: Omit<ReceiptUnit, "folder" | "repository" | "reason" | "base" | "commentsOnly" | "startState" | "endState"> = { codeEvidence: { proofs: [], tests: [], exercises: [], unverified: [], uncovered: [] },
  specificationEvidence: { contracts: [], weakened: [] }, changed: [], lines: noLines, inherited: [], unmeasured: [] } satisfies
  Omit<ReceiptUnit, "folder" | "repository" | "reason" | "base" | "commentsOnly" | "startState" | "endState">;

/** A unit's path as seen from the folder Pi runs in. */
export function inUnit(folder: string, path: string): string {
  return folder === "" ? path : `${folder}/${path}`;
}

/**
 * A unit's evidence as the operator and the agent read it from the folder Pi
 * runs in: its paths below its folder and its commands run from it.
 */
export function fromFolder(unit: ReceiptUnit): UnitEvidence {
  const { folder } = unit;
  const flat = { ...unit, ...unit.codeEvidence, ...unit.specificationEvidence };
  if (folder === "") return flat;
  const at = (path: string): string => inUnit(folder, path);
  const checked = (evidence: Evidence): Evidence => ({ ...evidence, files: evidence.files.map(at) });
  return { ...unit,
    proofs: flat.proofs.map((proof) => ({ ...proof, path: at(proof.path), evidence: checked(proof.evidence) })),
    contracts: flat.contracts.map((contract) => ({ ...contract, path: at(contract.path) })),
    tests: flat.tests.map((run) => ({ ...run, command: inFolder(folder, run.command), evidence: checked(run.evidence) })),
    exercises: flat.exercises.map((exercise) => ({ ...exercise, path: at(exercise.path),
      ...exercise.sources === undefined ? {} : { sources: exercise.sources.map(at) },
      ...exercise.sourceEvidence === undefined ? {} : { sourceEvidence: checked(exercise.sourceEvidence) },
      ...exercise.sourceGaps === undefined ? {} : { sourceGaps: exercise.sourceGaps.map((gap) => ({ ...gap, path: at(gap.path) })) } })),
    ...flat.models === undefined ? {} : { models: flat.models.map((model) => ({ ...model, path: at(model.path), evidence: checked(model.evidence) })) },
    ...flat.unheaded === undefined ? {} : { unheaded: flat.unheaded.map(at) },
    weakened: typeof flat.weakened === "string" ? flat.weakened : flat.weakened.map((change) => ({ ...change, path: at(change.path) })),
    unverified: flat.unverified.map(at),
    inherited: unit.inherited.map(at),
    unmeasured: unit.unmeasured.map((item) => ({ ...item, path: at(item.path) })),
    uncovered: flat.uncovered.map((lines) => ({ ...lines, path: at(lines.path) })),
    changed: typeof unit.changed === "string" ? unit.changed : unit.changed.map((file) => ({ ...file, path: at(file.path) })),
    lines: typeof unit.lines === "string" ? unit.lines : { ...unit.lines, binary: unit.lines.binary.map(at), generated: unit.lines.generated.map(at) } };
}

/** The receipt as its one unit, the folder Tesota runs in. */
export function receiptUnits(receipt: Receipt): readonly ReceiptUnit[] {
  return [{ ...receipt, folder: "" }];
}

/** The receipt's evidence, as from the folder Tesota runs in. */
export function allEvidence(receipt: Receipt): UnitEvidence {
  return fromFolder({ ...receipt, folder: "" });
}

/** How a folder in no repository is named: the folder the session runs in holds only its own files there. */
export function plainName(folder: string): string {
  return folder === "" ? "the workspace's own files" : folder;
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
  if (verdict === "proved") return `  proved        ${path}${assumed === 0 ? "" : `, ${trusting(assumed)} the change added`}`;
  if (verdict === "operator") return `  NOT proved    ${path}: the proof ${why(evidence)}`;
  const what = evidence.outcome === "vacuous" ? "Dafny verified nothing" : "an obligation fails";
  return `  NOT proved    ${path}: ${what}${verdict === "send_back" ? "; not repaired before the receipt" : again(evidenceEnd("proof", evidence))}`;
}

/** How a check that went back and came back unchanged ended: failing again only when it ran and failed (`checkEnd`), otherwise still a gap. */
const again = (end: ReturnType<typeof checkEnd>): string =>
  end === "failed" ? ", repeating a failure already sent back" : ", still could not be checked after being sent back";

function testLine({ command, declaration, verdict, evidence, failingTests, origin }: UnitEvidence["tests"][number]): string {
  if (declaration !== undefined) command += ` [declared check ${declaration.index + 1}]`;
  if (evidence.invalidated === "content_changed") return `  stale         ${command}: ${staleEvidenceWords}`;
  if (verdict === "proved") return `  passed        ${command}`;
  if (origin?.cause === "preexisting") return `  failed before ${command}: ${origin.reason}`;
  if (verdict === "operator") return `  NOT passed    ${command}: it ${why(evidence)}`;
  // Why Tesota couldn't tell whether the change causes the failure, when it couldn't.
  const unknown = origin?.cause === "unknown" ? `; ${origin.reason}` : "";
  if (verdict === "send_back") {
    return `  NOT passed    ${command}: it fails; not repaired before the receipt${failingTests === undefined ? "" : `: ${failingTests.join("; ")}`}${unknown}`;
  }
  if (failingTests === undefined || failingTests.length === 0) {
    return `  NOT passed    ${command}: it still fails after its failure went back${unknown}`;
  }
  return `  NOT passed    ${command}: these tests fail, as they did when they went back: ${failingTests.join("; ")}${unknown}`;
}

/** What was observed of a test against the base, never more: one that notices the change may still expect the wrong thing. */
const sensitivityText: Readonly<Record<TestExercise["sensitivity"], string>> = {
  fails_then_passes: "notices change", passes_on_base: "passes on base", unknown: "not checked  ",
};

/** Who set what a test expects: this request, when it added the test or changed it. */
const provenanceWords: Readonly<Record<TestExercise["provenance"], string>> = {
  added: "added in this request", changed: "changed in this request",
};

/** A test against the base, as one line of words: what it did there, then who set what it expects. */
const exerciseDetail = ({ provenance, reason }: TestExercise, attributable: boolean): string =>
  `${reason}; ${attributable ? provenanceWords[provenance] : "contribution unresolved"}`;

/** The change's lines by category in one row, when it changed any; a summary of the diff, not of what was verified. */
function linesRow(lines: UnitEvidence["lines"]): string[] {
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

const verdictText: Readonly<Record<NonNullable<ContractReview["assessment"]>["verdict"], string>> = {
  no_mismatch_identified: "the model identified no mismatch in the compared contract", partial_match: "the model identified a partial match",
  mismatch: "the model identified a mismatch", suspected_vacuity: "the model suspects contract vacuity",
};

/** ClaimCheck's plain-words reading of a contract, its precondition without a model's closing full stop. */
const restated = ({ preconditions, postcondition }: Restatement): string =>
  `assumes ${preconditions.trim().replace(/\.$/u, "")}; guarantees ${postcondition.trim()}`;

/** ClaimCheck's view of the contracts, always labelled a model's judgment, each with its restatement when one was made. */
function claimcheckLines(run: ClaimCheckRun | undefined, contracts: readonly ContractReview[]): string[] {
  return [...run === undefined ? [] : [`  model opinion Contract comparison${run.folder ? ` in ${run.folder}` : ""} ${run.status}${run.reason === undefined ? "" : `: ${run.reason}`}`,
    `                restatement model: ${run.restatedBy ?? "not attempted"}; comparison model: ${run.comparedBy ?? "not attempted"}`,
    ...run.failedStage === undefined ? [] : [`                failed stage: ${run.failedStage}`]],
    ...contracts.flatMap(({ path, name, assessment, restatement }) => [
      ...restatement === undefined ? [] : [`                ${name} in ${path}, restated without the request: ${restated(restatement)}`],
      ...assessment === undefined ? [] : [`                ${name} in ${path}: ${verdictText[assessment.verdict]}: ${assessment.explanation}`]])];
}

/**
 * What an added assumption trusts without proof, in plain words read from
 * the line as written: the function an `//@ extern` or `{:axiom}` trusts, a
 * lemma left without a body, or the condition an `assume` takes as true.
 * Dafny assumes an `{:axiom}`'s postcondition "to be true without proof"
 * (Dafny Reference Manual, `{:axiom}`).
 */
export function trustedWords({ annotation, function: trusted }: { readonly annotation: string; readonly function?: string }): string {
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
export function skippedWords({ function: unit, statement }: { readonly function?: string; readonly statement?: true }): string {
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
export type Check = "proof" | "tests" | "model" | "weakening" | "contract" | "exercise" | "request" | "coverage";

/**
 * One fact of the receipt for people, in plain words: what it asks of the
 * operator (`decisions`), its label, what it is about, why, and what only the
 * expanded view shows.
 */
export interface Finding {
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
export interface FindingGroup {
  readonly title: string;
  readonly noun?: readonly [string, string];
  readonly note: string;
  readonly item?: string;
  /** Who gave an opinion, when its title starts with that name and a colon, so a card can lead with what was said. */
  readonly source?: string;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
const checked = (evidence: Evidence): string =>
  `Checked ${evidence.files.join(", ")} · sha256 ${evidence.contentHash.slice(0, 12)} · ${seconds(evidence.durationMs)}`;

/** What mutation found about one contract, as a finding. */
export function contractFinding({ path, name, mutation }: ContractStrength): Finding {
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
export const evidenceEnd = (kind: "proof" | "command", evidence: Evidence): ReturnType<typeof checkEnd> =>
  checkEnd(kind, evidence.invalidated !== undefined, evidence.outcome, "not_started", false);

/** How a design model ended (`checkEnd`): `failed` only on an observed violation or a planted fault it didn't catch. */
export const modelEnd = ({ evidence, run, faults }: Pick<ModelResult, "evidence" | "run" | "faults">): ReturnType<typeof checkEnd> =>
  checkEnd("model", evidence.invalidated !== undefined, evidence.outcome, run, faults.some(({ verdict }) => verdict === "passes"));

/** A command's run as a finding: passed, still failing after it went back, or a gap because it did not run or is stale. */
export function commandFinding({ command, declaration, verdict, evidence, failingTests, origin }: Pick<UnitEvidence["tests"][number],
  "command" | "declaration" | "verdict" | "evidence" | "failingTests" | "origin">): Finding {
  const more = [`Ran in ${seconds(evidence.durationMs)} · sha256 ${evidence.contentHash.slice(0, 12)}`];
  if (declaration !== undefined) more.push(`Declared check ${declaration.index + 1} · configuration sha256 ${declaration.hash.slice(0, 12)}`);
  if (evidence.invalidated === "content_changed") {
    return { standing: "gap", check: "tests", label: "Tests stale", subject: command, detail: staleEvidenceWords, more };
  }
  const end = evidenceEnd("command", evidence);
  if (end === "passed" && verdict === "proved") return { standing: "holds", check: "tests", label: "Tests pass", subject: command, detail: "", more };
  // A failure the base already had shows nothing about the change, for or against it.
  if (origin?.cause === "preexisting") {
    return { standing: "gap", check: "tests", label: "Tests failed before the change", subject: command, detail: origin.reason, more };
  }
  if (origin?.cause === "unknown") more.push(`Cause unknown: ${origin.reason}`);
  if (end !== "failed") {
    return { standing: "gap", check: "tests", label: "Tests did not run", subject: command, detail: `it ${why(evidence)}`, more };
  }
  return { standing: "decide", check: "tests", failed: true, label: "Tests fail", subject: command,
    detail: failingTests === undefined || failingTests.length === 0 ? "the command fails"
      : `${plural(failingTests.length, "test fails", "tests fail")}: ${failingTests.join("; ")}`, more };
}

/** A counterexample as numbered steps in words, in the model's names, for the agent and the receipt. */
export function counterexampleSteps({ steps }: Counterexample): string[] {
  return steps.map(({ action, changes }, k) => `${k + 1}. ${action}${changes.length === 0 ? ", changing nothing" : `: ${changes.join(", ")}`}`);
}

export const linkWords: Readonly<Record<ModelLink, string>> = {
  linked: "linked to the code by its trace replay", no_replay: "not linked to the code", replay_failed: "not linked to the code: its replay fails",
};

/** What a model passing establishes, in one phrase: its invariants in every reachable state, and its faults caught. */
export function modelHolds({ header, states, faults }: ModelCheck): string {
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
export function modelWhy({ run, problems, evidence }: ModelCheck): string {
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
  if (verdict === "proved") {
    return { standing: "holds", check: "model", label: writtenWithCode ? "Model-checked, written with the code" : "Model-checked", subject: path,
      detail: `${modelHolds(model)}; ${linkWords[model.link]}`, more };
  }
  if (verdict === "operator") return { standing: "gap", check: "model", label: "Model not checked", subject: path, detail: modelWhy(model), more };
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
 * fault behaved, marked weaker when the request wrote it with its code; a
 * decision when it still fails or its faults pass after going back; a gap
 * when it could not be checked, a fault did not finish, it may be stale, or a
 * changed file declares no header. Model-checked is about the model: the
 * receipt says whether a replay links it to the code.
 */
function modelFindings(models: readonly ModelResult[], unheaded: readonly string[]): Finding[] {
  return [...models.flatMap((model) => [modelFinding(model),
    ...model.verdict !== "proved" ? [] : model.faults.filter(({ verdict }) => verdict === "unrun").map((fault): Finding => ({ standing: "gap",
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
  if (verdict === "proved") {
    return [`  model-checked ${path}: ${modelHolds(model)}; ${linkWords[model.link]}${model.writtenWithCode ? "; written with the code, so weaker" : ""}`,
      ...abstraction, `                content sha256 ${model.evidence.contentHash}`, ...stale];
  }
  if (verdict === "operator") return [`  not checked   ${path}: ${modelWhy(model)}`, ...stale];
  const unrepaired = "; not repaired before the receipt";
  if (counterexample !== undefined) {
    return [`  model fails   ${path}: ${counterexample.violation}${verdict === "send_back" ? unrepaired : ", repeating a counterexample already sent back"}`,
      ...counterexampleSteps(counterexample).map((step) => `                ${step}`), ...abstraction, ...stale];
  }
  const repeated = modelEnd(model) === "failed" ? undefined : again("gap");
  return [model.run === "passed" ? `  weak model    ${path}: ${failingFaults(model)}${verdict === "send_back" ? unrepaired : repeated ?? ", after they went back"}`
    : `  NOT checked   ${path}: ${modelWhy(model)}${verdict === "send_back" ? unrepaired : repeated ?? again("failed")}`, ...stale];
}

/**
 * A proof as a finding. One that holds only given parts the change trusts
 * without proving them (`assumed`) says how many, so it never reads as
 * proved outright.
 */
export function proofFinding({ path, verdict, evidence }: Pick<UnitEvidence["proofs"][number], "path" | "verdict" | "evidence">,
  assumed = 0): Finding {
  const summary = proofSummary(evidence);
  if (verdict === "proved") {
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

const judgmentWords: Readonly<Record<NonNullable<ContractReview["assessment"]>["verdict"], string>> = {
  no_mismatch_identified: "no mismatch identified in the compared contracts", partial_match: "partial match reported",
  mismatch: "mismatch reported", suspected_vacuity: "contract vacuity suspected",
};

/** ClaimCheck's view of each contract: a model's opinion, never evidence, and never one of the receipt's decisions. */
function opinionFindings(run: ClaimCheckRun | undefined, contracts: readonly ContractReview[]): Finding[] {
  if (run === undefined) return [];
  if (run.status === "not_run") {
    return [{ standing: "opinion", check: "request", label: "Not compared", subject: `the contracts${run.folder ? ` in ${run.folder}` : ""} with the request`,
      detail: `ClaimCheck ${run.reason}`, more: [],
      group: { title: "ClaimCheck did not compare the contracts with the request", note: `ClaimCheck ${run.reason}` } }];
  }
  const by = run.restatedBy === run.comparedBy ? `${run.comparedBy} restated and compared`
    : `${run.restatedBy} restated, ${run.comparedBy} compared`;
  // A contract short of the request shows the model's reason under its verdict, so the card says why.
  return contracts.flatMap(({ path, name, assessment: judgment, restatement }): Finding[] => judgment === undefined ? [] : [{ standing: "opinion",
    check: "request", label: judgment.verdict === "no_mismatch_identified" ? "Model: no mismatch identified" : "Model: assessment",
    subject: `${name} · ${path}`, detail: judgmentWords[judgment.verdict],
    more: [judgment.explanation, ...restatement === undefined ? [] : [`Restated without the request: ${restated(restatement)}.`],
      `A model's opinion, not a proof: ${by}.`],
    group: { title: `ClaimCheck: ${judgmentWords[judgment.verdict]}`, note: judgment.verdict === "no_mismatch_identified" ? "" : judgment.explanation,
      item: `${name} · ${path}`, source: "ClaimCheck" } }]);
}

/** Preserve each unit's attempted models and assessments when projecting a workspace review. */
function comparisonParts(receipt: Receipt): readonly { readonly run: ClaimCheckRun; readonly contracts: readonly ContractReview[] }[] {
  const comparison = receipt.requestReview.contractComparison;
  return comparison.runs.map((run) => ({ run, contracts: comparison.contracts.filter((contract) => contract.folder === (run.folder ?? ""))
 }));
}

/** The results someone could expect from an open case, as one phrase: models end each with a full stop. */
function either(outcomes: readonly string[]): string {
  return outcomes.map((outcome) => outcome.trim().replace(/\.$/u, "")).join(" or ");
}

/** The cases a model listed as left open by the request, one opinion each, for the operator to settle. */
function openCaseFindings(listed: OpenCases | undefined): Finding[] {
  // A refusal is not an opinion about the change; openCaseLines keeps its reason in the details.
  if (listed === undefined || listed.status !== "listed") return [];
  return listed.cases.map(({ input, outcomes }) => ({ standing: "opinion", check: "request", label: "Model: open case", subject: input,
    detail: either(outcomes), more: [`A model's list for you to settle, not a check: ${listed.model}.`],
    group: { title: `% for you to settle, listed by ${listed.model}`, noun: ["open case", "open cases"], note: "",
      item: `${input}: ${either(outcomes)}` } }));
}

/** The receipt's lines for the open cases a model listed, labelled a model's opinion. */
function openCaseLines(listed: OpenCases | undefined): string[] {
  if (listed === undefined) return [];
  if (listed.status !== "listed") return [`  not listed    the cases the request leaves open: ${listed.reason}`];
  if (listed.cases.length === 0) return [`  model listed  no case the request leaves open, by ${listed.model}; a model's opinion, not a check`];
  return [`  model listed  by ${listed.model}, cases the request may leave open, for you to settle; a model's opinion, not a check:`,
    ...listed.cases.map(({ input, outcomes }) => `                ${input}: ${either(outcomes)}`)];
}

const weakeningWords: Readonly<Record<Weakening["kind"], string>> = {
  removed_contract: "removes or changes a contract line", added_requires: "adds a precondition to a function the base had",
  added_assume: "trusts something without proving it", added_skip: "leaves something out of the proof",
  deleted_test: "deletes a test file", edited_test: "edits a test",
  changed_check_script: "changes the command or selection of check script",
};

/** What the summary asks the operator to review for each kind of change that may weaken the evidence: a heuristic, never a confirmed weakening. */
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

/**
 * The receipt's findings for people: everything it records, each with what
 * it asks of the operator. A model's judgment is an `opinion`: shown, never
 * counted (`decisions`).
 */
export function receiptFindings(receipt: Receipt): Finding[] {
  if (receipt.stopped !== undefined) {
    return [{ standing: "decide", check: "coverage", label: "Not verified", subject: "this request's changes",
      detail: receipt.stopped, more: [] }];
  }
  return [...unitFindings(allEvidence(receipt)),
    ...comparisonParts(receipt).flatMap(({ run, contracts }) => opinionFindings(run, contracts)), ...openCaseFindings(receipt.requestReview.openCases)];
}

/** One unit's findings, from the folder Pi runs in; each unit's tests decide how its unproved files are worded. */
function unitFindings(receipt: UnitEvidence, folder = ""): Finding[] {
  if (!verified(receipt)) {
    return [{ standing: "decide", check: "coverage", label: "Not verified", subject: "this request's changes",
      detail: receipt.reason ?? "the project has no Git repository, so Tesota cannot tell which files changed", more: [] }];
  }
  const tested = receipt.tests.length > 0 && receipt.tests.every(({ verdict }) => verdict === "proved");
  const unproved = tested ? "Not proved" : "Not verified";
  const covered = coveredPaths(receipt);
  const unread = typeof receipt.weakened === "string";
  const found: Finding[] = [
    ...fingerprintFindings(receipt, folder),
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
      const detail = exerciseDetail(exercise, resolved(receipt));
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

function resolved(receipt: UnitEvidence): boolean {
  return receipt.attribution === "diff" || attributionResolved(receipt.base, receipt.startState, receipt.endState, receipt.repository);
}

/** Attribution limits affect what is known, never the inherited paths' status or the checks' evidence. */
function fingerprintFindings(receipt: UnitEvidence, folder = ""): Finding[] {
  const measurements = receipt.exercises.length > 0 || receipt.contracts.length > 0
    ? "recorded exercise and contract measurements do not establish request attribution"
    : "test exercise, contract strength and ClaimCheck were not measured";
  return [...resolved(receipt) ? [] : [{ standing: "gap" as const, check: "coverage" as const,
    label: "Attribution unresolved", subject: folder, detail: `${folder === "" ? "" : `${folder}: `}history moved, could not be read, or was not captured; ${measurements}. Changes are compared with the request's start, not attributed to this request`, more: [] }],
  ...([receipt.startState, receipt.endState] as const).flatMap((state, k): Finding[] => state?.status !== "unknown" ? []
    : [{ standing: "gap", check: "coverage", label: k === 0 ? "Unknown start state" : "Unknown end state", subject: "",
      detail: `${state.reason}; verification compares against the admission base`, more: [] }]),
  ...receipt.unmeasured.map(({ path, reason }): Finding => ({ standing: "gap", check: "coverage", label: "Unmeasured", subject: path,
    detail: reason, more: [] }))];
}

/** How many of the receipt's findings need the operator; none makes it clean, in the footer and the conversation alike. */
export function receiptDecisions(receipt: Receipt): number {
  return decisions(receiptFindings(receipt).map(({ standing }) => standing));
}

/** The receipt's color (`verdictTone`), from its findings, in the footer and the conversation alike. */
export function receiptTone(findings: readonly Finding[]): ReturnType<typeof verdictTone> {
  return verdictTone(decisions(findings.map(({ standing }) => standing)),
    findings.some(({ standing, failed }) => standing === "decide" && failed === true), findings.filter(({ standing }) => standing === "gap").length);
}

/** Where a receipt stands (`runStanding`), in one word for every surface that shows it. */
export type ReceiptStanding = ReturnType<typeof runStanding>;

/** The receipt with no unit listing an unproved file, so its findings hold every gap but those (`runStanding` weighs them per path). */
function withoutUnproved(receipt: Receipt): Receipt {
  return { ...receipt, codeEvidence: { ...receipt.codeEvidence, unverified: [] } };
}

/** One changed path of a verified unit as `runStanding` weighs it. */
interface ChangedPath { readonly path: string; readonly proved: boolean; readonly tested: boolean; readonly exercised: boolean }

/**
 * Each path a verified unit records as changed, read per unit, never
 * guessing for verified: proved unless its `unverified` lists it or it belongs
 * to a model without a current passing check; tested
 * when the unit ran a command and every one passed; exercised when the unit
 * lists exactly that one path unproved, records an exercise, and every
 * exercise is `fails_then_passes`.
 */
function changedPaths(unit: UnitEvidence): ChangedPath[] {
  const tested = unit.tests.length > 0 && unit.tests.every(({ verdict }) => verdict === "proved");
  // Every path the receipt records as changed: the inventory, and each file it lists unproved, proved, with lines uncovered, or modeled.
  const changed = [...typeof unit.changed === "string" ? [] : unit.changed.map(({ path }) => path), ...unit.unverified,
    ...unit.proofs.map(({ path }) => path), ...unit.uncovered.map(({ path }) => path), ...(unit.models ?? []).map(({ path }) => path)];
  const uncheckedModelFiles = new Set((unit.models ?? []).filter(({ verdict, evidence }) =>
    verdict !== "proved" || evidence.invalidated !== undefined).flatMap(({ path, header }) => modelOwnFiles(path, header)));
  return [...new Set(changed)].map((path) => ({ path, proved: !unit.unverified.includes(path) && !uncheckedModelFiles.has(path), tested,
    exercised: unit.exercises.some((exercise) => sourceCredit(exercise.sources?.includes(path) === true,
      exercise.sourceEvidence?.outcome === "passed", exercise.sourceEvidence !== undefined && exercise.sourceEvidence.invalidated === undefined)) }));
}

/** The unit's unproved files that are covered all the same (`pathCovered`, as the standing reads them): tested and exercised. */
function coveredPaths(unit: UnitEvidence): ReadonlySet<string> {
  return new Set(changedPaths(unit).filter(({ proved, tested, exercised }) => !proved && pathCovered(proved, tested, exercised))
    .map(({ path }) => path));
}

/**
 * The receipt's standing (`runStanding`, proved) from what it records: each
 * verified unit's changed paths, read per unit, never guessing for verified;
 * whether anything changed, from those paths, an unreadable inventory or a
 * change of comments alone; the proofs, commands and models that passed on
 * current content; whether one ran and showed the change wrong
 * (`checkEnd`), one that couldn't be checked or is stale being a gap; its other gaps, an unreadable
 * inventory among them; what needs the operator; and whether it stopped.
 */
export function receiptStanding(receipt: Receipt): ReceiptStanding {
  // A folder of repositories keeps its checks in its units, as the footer reads them too.
  const evidence = allEvidence(receipt);
  const { proofs, tests, models = [] } = evidence;
  const passed = [...proofs, ...tests, ...models].filter(({ verdict, evidence: run }) => verdict === "proved" && run.invalidated === undefined).length;
  const failed = [...proofs.map(({ evidence: run }) => evidenceEnd("proof", run)), ...tests.map(({ evidence: run }) => evidenceEnd("command", run)),
    ...models.map(modelEnd)].includes("failed");
  const units = receiptUnits(receipt).filter(verified).map(fromFolder);
  const paths = units.flatMap(changedPaths);
  // An inventory Git couldn't read is a gap: nothing shows every path it changed was covered.
  const unreadable = units.filter(({ changed }) => changed === "unreadable").length + (evidence.changed === "unreadable" ? 1 : 0);
  const gaps = receiptFindings(withoutUnproved(receipt)).filter(({ standing }) => standing === "gap").length + unreadable;
  // A change of comments alone changed lines, whatever paths the receipt names.
  return runStanding(evidence.changed === "unreadable" || paths.length > 0 || evidence.commentsOnly === true, receipt.stopped !== undefined,
    receiptDecisions(receipt), failed, passed, gaps, paths.map(({ proved }) => proved), paths.map(({ tested }) => tested),
    paths.map(({ exercised }) => exercised));
}

/** One row of the summary that names a method: what it ran on and how each run ended, never more. */
export interface SummaryMethod { readonly glyph: string; readonly method: string; readonly text: string }

/** Findings of one reason as one row of the summary, every path they name kept in `items`. */
export interface SummaryGroup {
  readonly glyph: string;
  readonly title: string;
  readonly note: string;
  readonly items: readonly string[];
  /** A model's agreement, which only the expanded card shows. */
  readonly quiet?: true;
  /** Who gave the opinion (`FindingGroup.source`). */
  readonly source?: string;
}

/**
 * The receipt's summary, from its `details`: the counts, each method's
 * runs, then what needs review (`flags`, failed checks first among them),
 * the verification limits, and apart from both the models' opinions and the
 * request's context, which are neither evidence nor counted.
 */
export interface ReceiptSummary {
  readonly counts: string;
  readonly tone: ReturnType<typeof verdictTone>;
  readonly methods: readonly SummaryMethod[];
  /** What holds that no method row says, such as a change of comments only. */
  readonly notes: readonly SummaryGroup[];
  readonly flags: readonly SummaryGroup[];
  readonly limits: readonly SummaryGroup[];
  readonly opinions: readonly SummaryGroup[];
  readonly context: string;
}

export const ACCEPTANCE = "Acceptance remains with the reviewer.";
export const OPINIONS = "Request review \u2014 model opinion";

/** Within each group of the summary, what most changes whether the evidence can be trusted comes first. */
const ORDER: readonly Check[] = ["proof", "tests", "model", "weakening", "contract", "exercise", "request", "coverage"];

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
  return { ran: "none", words: evidence.outcome === "vacuous" ? "verified nothing" : "did not run" };
}

/** A count of `of` in which `held` hold, said as all of them or as how many of them. */
const outOf = (held: number, of: number, one: string, many: string): string =>
  held === of ? plural(of, one, many) : `${held} of ${plural(of, one, many)}`;

function methodRows(evidence: Pick<UnitEvidence, "proofs" | "tests" | "models" | "exercises" | "contracts" | "weakened">): SummaryMethod[] {
  const proofs = evidence.proofs.map(({ path, verdict, evidence: run }) => {
    const assumed = addedAssumptions(run.files, evidence.weakened);
    const ended = verdict === "proved" ? { ran: assumed === 0 ? "holds" as const : "partly" as const,
      words: assumed === 0 ? "" : trusting(assumed) } : notHeld(evidenceEnd("proof", run), run);
    return { ran: ended.ran, text: [path, ended.words, clock(run.durationMs)].filter((part) => part !== "").join(" · ") };
  });
  const tests = evidence.tests.map(({ command, verdict, evidence: run }) => {
    const ended = verdict === "proved" ? { ran: "holds" as const, words: "" } : notHeld(evidenceEnd("command", run), run);
    return { ran: ended.ran, text: [command, ended.words, clock(run.durationMs)].filter((part) => part !== "").join(" · ") };
  });
  // A passing model is model-checked, about the model: never proved, and its row says whether anything links it to the code.
  // Model-checked holds outright only when every planted fault ran, the request did not write the model with its code,
  // and nothing says it may be stale; otherwise its limits say why it holds less (`modelFindings`).
  const outright = (model: ModelResult): boolean => !model.writtenWithCode && stalenessFindings(model).length === 0 &&
    model.faults.every(({ verdict }) => verdict !== "unrun");
  const models = (evidence.models ?? []).map((model) => {
    const { path, verdict, link, writtenWithCode, evidence: run } = model;
    const ended = verdict === "proved" ? { ran: outright(model) ? "holds" as const : "partly" as const,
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
  if (standing === "opinion") return "◇";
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
    return { glyph: findingGlyph(first), title, note: group?.note ?? first.detail, items, ...group?.source === undefined ? {} : { source: group.source },
      ...first.standing === "opinion" && first.label === "Model: no mismatch identified" ? { quiet: true as const } : {} };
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
  const inherited = allEvidence(receipt).inherited.length;
  const opinions = grouped(of("opinion"));
  // An opinion worth reading is named beside the counts so a clean summary never hides it; it is never counted as evidence.
  const toRead = opinions.filter(({ quiet }) => quiet !== true).length;
  return {
    counts: [...failed === 0 ? [] : [plural(failed, "failed check", "failed checks")],
      counted(flags, "review flag", "review flags", "no review flags"),
      counted(of("gap").length, "verification limit", "verification limits", "no verification limits"),
      ...toRead === 0 ? [] : [plural(toRead, "opinion to read", "opinions to read")]].join(" · ")
      .replace(/^n/u, "N"),
    tone: summaryTone(receipt, findings),
    methods: receipt.stopped === undefined ? methodRows(allEvidence(receipt)) : methodRows({ ...noEvidence.codeEvidence, ...noEvidence.specificationEvidence }),
    notes: grouped(of("holds").filter(({ check }) => check === "coverage")),
    flags: grouped(of("decide")), limits: grouped(of("gap")), opinions,
    context: (inherited === 0 ? [] : [`${plural(inherited, "file", "files")} already uncommitted, not this request's`]).join(" · "),
  };
}

/** A method's rows with their names in one column, as wide as the longest name and three more. */
export function methodWidth(methods: readonly SummaryMethod[]): number {
  return Math.max(...methods.map(({ method }) => method.length)) + 3;
}

/** Every fact the receipt records, one per line, as its details show them: each method's runs, each path, each reason. */
export function receiptDetailLines(receipt: Receipt): string[] {
  return [...receiptLines(receipt), ...requestJudgmentLines(receipt), `From ${receipt.base?.slice(0, 12) ?? "the first commit"} · Tesota ${receipt.engine}`];
}

/** The judged request IDs, apart from check evidence and acceptance, including every capacity omission. */
function requestJudgmentLines(receipt: Pick<Receipt, "requestReview">): string[] {
  const ids = (runs: readonly number[]): string => runs.length < 2 ? runs.join("")
    : `${runs.slice(0, -1).join(", ")} and ${runs.at(-1)}`;
  const requests = (runs: readonly number[]): string => `${runs.length === 1 ? "request" : "requests"} ${ids(runs)}`;
  return receipt.requestReview.context.flatMap(({ method, stage, folder, requests: given, omitted }) => {
    const judge = stage === "restatement" ? "ClaimCheck blind restatement" : method === "claimcheck" ? "ClaimCheck" : "Open cases";
    const unit = folder === "" ? "" : ` · ${plainName(folder)}`;
    return [`${judge} context: ${given.length === 0 ? "no requests supplied" : requests(given.map(({ run }) => run))}${unit}`,
      ...omitted.length === 0 ? [] : [`${judge} left out ${requests(omitted)}: context capacity${unit}`]];
  });
}

/**
 * The receipt as the operator reads it in plain text: the summary,
 * then every fact under Details, then the request's context. Built from
 * `details`, apart from the Markdown, so no Markdown escape is in it.
 */
export function renderReceipt(receipt: Receipt): string {
  const summary = receiptSummary(receipt);
  const width = methodWidth(summary.methods);
  const groups = (list: readonly SummaryGroup[]): string[] =>
    list.flatMap(({ glyph, title, note }) => [`${glyph} ${title}`, ...note === "" ? [] : [`  ${note}`]]);
  const found = groups([...summary.notes, ...summary.flags, ...summary.limits]);
  return ["Tesota receipt", `Evidence standing: ${receiptStanding(receipt)}`, summary.counts, "",
    ...receiptRequestContextLines(receipt), "", "Code evidence",
    ...summary.methods.filter(({ method }) => method !== "Contracts").map(({ glyph, method, text }) => `${glyph} ${method.padEnd(width)}${text}`),
    ...found.length === 0 ? [] : ["", ...found],
    "", ...receiptSpecificationLines(receipt),
    "", OPINIONS, ...requestReviewLines(receipt), ...groups(summary.opinions),
    "", "Details", ...receiptDetailLines(receipt), "", ACCEPTANCE].join("\n");
}

export function requestReviewLines(receipt: Pick<Receipt, "requestReview">): string[] {
  const { contractComparison, openCases } = receipt.requestReview;
  return [`Contract comparison: ${contractComparison.status}${contractComparison.reason === undefined ? "" : `; ${contractComparison.reason}`}`,
    `Open cases: ${openCases.status}; ${"reason" in openCases ? openCases.reason : `${openCases.cases.length} listed`}`];
}

export function receiptRequestContextLines(receipt: Pick<Receipt, "requestContext">): string[] {
  return ["Request context", ...receipt.requestContext.requests.length === 0 ? ["No request messages recorded."] : [], ...receipt.requestContext.requests.flatMap(({ run, text }) =>
    [`Request ${run}`, ...text])];
}

export function receiptSpecificationLines(receipt: Receipt, expanded = true): string[] {
  const evidence = allEvidence(receipt);
  return ["Specification evidence", ...evidence.contracts.flatMap((contract) => expanded ? mutationLines(contract) : mutationLines(contract).slice(0, 1)),
    ...typeof evidence.weakened === "string" ? [`Weakening not checked: ${evidence.weakened}`] : evidence.weakened.flatMap(weakening)];
}

/** A stopped run's inventory: each path it left changed, or why it could not be read. */
function leftLines(receipt: Receipt): string[] {
  return typeof receipt.changed === "string" ? [`  not read      what the run left changed: ${receipt.reason ?? "Git could not tell"}`]
    : receipt.changed.map(({ path, blob }) => `  left changed  ${path}${blob === null ? " (deleted)" : ""}`);
}

/** The receipt's evidence lines, as its details show them. */
function receiptLines(receipt: Receipt): string[] {
  if (receipt.stopped !== undefined) return [`  not verified  this request's changes: ${receipt.stopped}`, ...leftLines(receipt)];
  return [...unitLines(allEvidence(receipt)),
  // One row for the whole change, last: it sums up the diff, not the evidence.
  ...linesRow(allEvidence(receipt).lines),
  ...comparisonParts(receipt).flatMap(({ run, contracts }) => claimcheckLines(run, contracts)),
  ...openCaseLines(receipt.requestReview.openCases)];
}

/** One unit's lines of the receipt, from the folder Pi runs in. */
function unitLines(receipt: UnitEvidence): string[] {
  if (!verified(receipt)) {
    return [`  not verified  this request's changes: ${receipt.reason ?? "the project has no Git repository, so Tesota cannot tell which files changed"}`];
  }
  const tested = receipt.tests.length > 0 && receipt.tests.every(({ verdict }) => verdict === "proved");
  const listed = [
    ...fingerprintFindings(receipt).filter(({ label }) => label !== "Attribution unresolved").map(({ label, subject, detail }) => `  not measured  ${label}: ${subject}${subject === "" ? "" : ": "}${detail}`),
    ...receipt.inherited.length === 0 ? [] : [`  inherited     ${receipt.inherited.length} ${receipt.inherited.length === 1 ? "file" : "files"} already uncommitted, not this request's`,
      ...receipt.inherited.map((path) => `                ${path}`),
      "                The tests ran with them; an exercise test relying on them may be misjudged against the base."],
    ...receipt.proofs.flatMap(({ path, verdict, evidence }) =>
      [line(path, verdict, evidence, addedAssumptions(evidence.files, receipt.weakened)),
        ...verdict === "proved" && evidence.invalidated === undefined ? [`                ${proofScope}`] : [],
        `                content sha256 ${evidence.contentHash}`]),
    ...receipt.contracts.flatMap(mutationLines),
    ...receipt.tests.map(testLine),
    ...(receipt.models ?? []).flatMap(modelLines),
    ...(receipt.unheaded ?? []).map((path) => `  not checked   ${path}: it declares no tesota-model header, so no model check ran`),
    ...receipt.exercises.map((exercise) => `  ${sensitivityText[exercise.sensitivity]} ${exercise.path}: ${exerciseDetail(exercise, resolved(receipt))}`),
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
