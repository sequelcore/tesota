import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { changeLines } from "./change-lines.js";
import { type ChangeStatus, type ChangedFile, changedLines } from "./diff-lines.js";
import { currentContent, type Evidence } from "./evidence.js";
import { engineName } from "./engine-name.js";
import { git, gitOutput, gitStopped } from "./git.js";
import { checkModel, modelFailure, plannedModels } from "./model-check.js";
import { modelOwnFiles } from "./model-files.js";
import { type OperationSink, type OperationSpec, Operations } from "./operations.js";
import { owningProjects, type ProjectChecks } from "./projects.js";
import { uncoveredLines } from "./proof-coverage.js";
import { combineComparisons, contractStrength } from "./proof-guarantees.js";
import { type ModelResult, noEvidence, noRequestReview, type Receipt, type ReceiptCheckPlan, type ReceiptUnit, type UnitEvidence } from "./receipt.js";
import { pathBlobs } from "./request-fingerprint.js";
import { type Against, exerciseSourcePaths, exerciseTests, runCommands } from "./test-rung.js";
import { commentLines, type FileChange, isSourcePath, isTestPath, needsContent, weakenedEvidence, withGrammarComments } from "./verification-changes.js";
import { commandVerdict, gateVerdict } from "./verification/gate-rule.js";
import { annotations, proofSources, proveFile } from "./verification/lemmascript-verifier.js";
import { checksModel } from "./verification/model-rule.js";

/**
 * Settling a change: proving, testing, measuring and checking what differs
 * from a base, and the receipt that records it (`settleDiff`).
 */

async function gitPaths(root: string, args: readonly string[], signal?: AbortSignal): Promise<string[] | undefined> {
  return (await git(root, [...args, "-z"], undefined, signal))?.split("\0").filter((path) => path !== "");
}

/** `git diff` from `base`, relative to the project, as this module reads it whatever the operator's Git configuration. */
function diffFrom(base: string, ...options: string[]): string[] {
  return ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames",
    "--relative", "--src-prefix=a/", "--dst-prefix=b/", ...options, base];
}

/**
 * Each file changed during the request, as the run leaves it: the blob id Git would
 * store for its content, or null once deleted; `unreadable` when Git cannot
 * tell. A pull request's commit holds the receipt's content exactly where its
 * blobs match (`changedAfter`).
 */
async function recordedChanges(root: string, changed: readonly string[], signal?: AbortSignal): Promise<Receipt["changed"]> {
  const prefix = await git(root, ["rev-parse", "--show-prefix"], undefined, signal);
  if (prefix === undefined) return "unreadable";
  const blobs = await pathBlobs(root, changed, prefix.trimEnd(), signal);
  return blobs === undefined ? "unreadable" : [...blobs].map(([path, blob]) => ({ path, blob }))
    .sort((a, b) => a.path < b.path ? -1 : 1);
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try { return await readFile(path, "utf8"); } catch { return undefined; }
}

const statuses: Readonly<Record<string, ChangeStatus>> = { A: "added", D: "deleted" };

/** A tracked file that differs from the base, with how. */
type ListedFile = Pick<ChangedFile, "path" | "status">;

/** Each tracked file that differs from the commit `base`, relative to the project, with its status; nothing when Git cannot tell. */
async function listedFromBase(root: string, base: string, signal?: AbortSignal): Promise<ListedFile[] | undefined> {
  const fields = (await git(root, [...diffFrom(base, "--name-status"), "-z"], undefined, signal))?.split("\0");
  if (fields === undefined) return undefined;
  const listed: ListedFile[] = [];
  for (let k = 0; k + 1 < fields.length; k += 2) {
    listed.push({ path: fields[k + 1] ?? "", status: statuses[fields[k] ?? ""] ?? "modified" });
  }
  return listed;
}

/** The diff from `base` of the files `listed` from it, or why the gate cannot read it. */
async function diffFromBase(root: string, base: string, listed: readonly ListedFile[]):
  Promise<ChangedFile[] | Exclude<UnitEvidence["weakened"], readonly unknown[]>> {
  const diff = await gitOutput(root, diffFrom(base, "--unified=0"));
  if (diff === "too_large") return "too_large";
  if (diff === undefined) return "unreadable";
  return changedLines(diff, listed);
}

/**
 * Each changed file's lines from `base`, with its content where the
 * weakening rules need it (`needsContent`) and the comment-only lines a
 * grammar reads in it (`withGrammarComments`), or why the change could not be
 * read. `listed` are the tracked files that differ from `base`. A changed
 * file the base lacks, untracked or before the first commit, counts as added whole.
 */
async function fileChanges(root: string, base: string | null, changed: readonly string[], listed: readonly ListedFile[]):
  Promise<FileChange[] | Exclude<UnitEvidence["weakened"], readonly unknown[]>> {
  const diffed = base === null ? [] : await diffFromBase(root, base, listed);
  if (typeof diffed === "string") return diffed;
  const inDiff = new Set(diffed.map(({ path }) => path));
  // A proof's last generated program: `lsc regen` rewrites it from the source and drops from the proof what it no longer generates.
  const generated = (path: string): Promise<string | undefined> =>
    path.endsWith(".dfy") ? readIfPresent(join(root, `${path}.gen`)) : Promise.resolve(undefined);
  const whole = await Promise.all(changed.filter((path) => !inDiff.has(path)).map(async (path): Promise<FileChange> => {
    const content = await readIfPresent(join(root, path));
    return { path, status: "added", removed: [], content, generated: await generated(path),
      added: content?.split(/\r?\n/u).map((text, k) => ({ number: k + 1, text })) ?? [] };
  }));
  const read = await Promise.all(diffed.map(async (file): Promise<FileChange> => base === null || !needsContent(file) ? file
    : { ...file, content: await readIfPresent(join(root, file.path)), baseContent: await git(root, ["show", `${base}:./${file.path}`]),
      generated: await generated(file.path) }));
  return (await Promise.all([...read, ...whole].map(withGrammarComments))).sort((a, b) => a.path < b.path ? -1 : 1);
}

async function hasAnnotations(root: string, path: string): Promise<boolean> {
  try { return annotations(await readFile(join(root, path), "utf8")).length > 0; } catch { return false; }
}

/**
 * The changed TypeScript files with `//@` contracts, and those whose `.dfy`
 * proof changed, wherever LemmaScript keeps it (`proofSources`), since a
 * proof's hand-written lines are part of what it proves.
 */
async function contractFiles(root: string, changed: readonly string[], signal: AbortSignal): Promise<string[]> {
  const sources = new Set(changed.filter((path) => path.endsWith(".ts") && !path.endsWith(".d.ts")));
  // A source found already is not asked about again (`proofSources`).
  for (const path of changed.filter((changedPath) => /\.dfy(\.gen)?$/u.test(changedPath))) {
    for (const source of await proofSources(root, path, signal, sources)) sources.add(source);
  }
  const files: string[] = [];
  for (const path of [...sources].sort()) if (await hasAnnotations(root, path)) files.push(path);
  return files;
}

/**
 * The test rung: the commands of the projects that own the changed files
 * (`suggestChecks`, `owningProjects`) run on the change. A command that
 * fails runs on the base too (`runCommands`), and a failure the base already
 * had is the operator's (`commandVerdict`). When every command passes, each
 * changed or added test runs over the base, which shows whether it
 * exercises the change.
 */
async function testRung(root: string, base: string | null, changed: readonly string[], signal: AbortSignal, ops: OperationSink,
  against: Against, admitted: readonly ProjectChecks[], sourceDeadline: () => number): Promise<Pick<UnitEvidence, "tests" | "exercises">> {
  const projects = owningProjects(admitted, changed);
  const tests = (await runCommands(root, projects, changed, signal, ops, undefined, against)).map((run) => ({ ...run,
    verdict: commandVerdict(run.evidence.outcome, run.command, [], run.origin?.cause === "preexisting") }));
  const passed = tests.every(({ evidence }) => evidence.outcome === "passed");
  // A snapshot or a fixture counts as a test for weakened evidence, but is not one a runner can run alone.
  const runnable = changed.filter((path) => isTestPath(path) && isSourcePath(path));
  const present = (await Promise.all(runnable.map(async (path) => await readIfPresent(join(root, path)) === undefined ? [] : [path]))).flat();
  const exercises = passed && base !== null ? await exerciseTests(root, base, present, changed, projects, signal, ops, undefined) : [];
  if (!passed || base === null || exercises.length === 0) return { tests, exercises };
  if ("unfaithful" in against) {
    const sources = changed.filter((path) => isSourcePath(path) && !isTestPath(path));
    return { tests, exercises: exercises.map((exercise) => ({ ...exercise, sources: [],
      sourceGaps: sources.map((path) => ({ path, reason: against.unfaithful })) })) };
  }
  const source = await exerciseSourcePaths(root, base, present, changed, admitted, signal, ops, undefined, sourceDeadline());
  return { tests, exercises: exercises.map((exercise) => ({ ...exercise, ...source.get(exercise.path) })) };
}

/** The files that proved, as changed and at the request's base, whose contracts and covered lines the receipt measures. */
async function provedSources(root: string, base: string | null, proofs: UnitEvidence["proofs"]): Promise<ProvedSource[]> {
  return Promise.all(proofs.filter(({ verdict }) => verdict === "proved").map(async ({ path, evidence }) => ({ path,
    checked: evidence.files, source: await readIfPresent(join(root, path)) ?? "",
    ...evidence.proofInfo === undefined ? {} : { proofInfo: evidence.proofInfo },
    baseSource: base === null ? undefined : await git(root, ["show", `${base}:./${path}`]) })));
}

type ProvedSource = { readonly path: string; readonly checked: readonly string[]; readonly source: string;
  readonly baseSource: string | undefined; readonly proofInfo?: NonNullable<Evidence["proofInfo"]> };

/** The changed lines of each TypeScript file that proved that no contract's proof covers (`uncoveredLines`). */
async function uncovered(sources: readonly ProvedSource[], changes: Awaited<ReturnType<typeof fileChanges>>,
  weakened: UnitEvidence["weakened"], signal: AbortSignal): Promise<UnitEvidence["uncovered"]> {
  if (typeof changes === "string" || typeof weakened === "string") return [];
  const byPath = new Map(changes.map((change) => [change.path, change]));
  return (await Promise.all(sources.map(async ({ path, checked, source, baseSource, proofInfo }) => {
    const change = byPath.get(path);
    return change === undefined || !path.endsWith(".ts") ? [] : [await uncoveredLines(change, checked, source, baseSource, weakened, proofInfo, signal)];
  }))).flat();
}

/**
 * Whether a file's change holds no code: it added or removed lines, and each
 * is blank or only a comment (`commentLines`). A file whose lines Git did
 * not show, binary or with a change too large to read, may hold code.
 */
function onlyComments(change: FileChange | undefined): boolean {
  if (change === undefined) return false;
  const comments = commentLines(change);
  const blank = ({ text }: { text: string }): boolean => text.trim() === "";
  return change.added.length + change.removed.length > 0 && change.added.every((line) => blank(line) || comments.added(line)) &&
    change.removed.every((line) => blank(line) || comments.removed(line));
}

/**
 * The changed files no proof or model check accounts for (`covered`), other than
 * test files and files whose change holds no code (`onlyComments`), and whether no file's
 * change held any.
 */
function unprovedFiles(changes: Awaited<ReturnType<typeof fileChanges>>, changed: readonly string[],
  covered: ReadonlySet<string>): Pick<UnitEvidence, "unverified" | "commentsOnly"> {
  const read = typeof changes === "string" ? [] : changes;
  const unverified = changed.filter((path) => !covered.has(path) && !isTestPath(path) &&
    !onlyComments(read.find((file) => file.path === path)));
  return read.length > 0 && read.every(onlyComments) ? { unverified, commentsOnly: true } : { unverified };
}

/** The checkout as it differs from the base: what changed, how, and what may weaken the evidence. */
interface ChangedUnit {
  readonly root: string;
  readonly base: string;
  readonly changed: readonly string[];
  readonly changes: Awaited<ReturnType<typeof fileChanges>>;
  readonly weakened: UnitEvidence["weakened"];
  readonly unreadable: boolean;
}

/**
 * The paths that differ from H: those present, untracked included, and with them the deleted, from one listing
 * of the tracked ones (`listed`); every tracked file, as added, when H is null. Nothing when Git cannot tell.
 */
async function pathsFromBase(root: string, base: string | null, signal?: AbortSignal):
  Promise<{ present: string[]; all: string[]; listed: ListedFile[] } | undefined> {
  const listed = base === null
    ? (await gitPaths(root, ["ls-files", "--cached"], signal))?.map((path): ListedFile => ({ path, status: "added" }))
    : await listedFromBase(root, base, signal);
  const untracked = await gitPaths(root, ["ls-files", "--others", "--exclude-standard"], signal);
  if (listed === undefined || untracked === undefined) return undefined;
  const present = listed.filter(({ status }) => status !== "deleted").map(({ path }) => path);
  return { present: [...new Set([...present, ...untracked])].sort(),
    all: [...new Set([...listed.map(({ path }) => path), ...untracked])].sort(), listed };
}

/** How long a stopped run's inventory may read Git before the receipt says it ran past its limit. */
export const STOP_INVENTORY_TIME_LIMIT_MS: number = 30_000;

/** What a stopped run left, or why it could not be read. */
type Inventory = Pick<UnitEvidence, "changed" | "lines" | "reason">;

/**
 * What a stopped run left in the checkout, read and never run: each path
 * that differs from the base, deleted or untracked included, with its final
 * blob; `unreadable`, with why, when Git cannot tell, never an empty list.
 * `signal` stops its Git.
 */
async function leftChanged(root: string, base: string, signal: AbortSignal): Promise<Inventory> {
  const paths = (await pathsFromBase(root, base, signal))?.all;
  const changed = paths === undefined ? "unreadable" : await recordedChanges(root, paths, signal);
  if (changed === "unreadable") return { changed, lines: "unreadable", reason: "Git could not read what changed when the run stopped" };
  return { changed, lines: await changeLines(root, base, changed.map(({ path }) => path), signal) };
}

/** What a stop cut short, as the receipt says it: no check runs after a stop, and none runs again. */
function cutShort({ interrupted, notStarted }: ReturnType<Operations["unfinished"]>): string {
  return [...interrupted.length === 0 ? [] : [`interrupted: ${interrupted.join(", ")}`],
    ...notStarted.length === 0 ? [] : [`not started: ${notStarted.join(", ")}`], "no later check ran"].join("; ");
}

/**
 * The checkout as it differs from `base`; nothing when nothing differs, or
 * when Git cannot read the checkout.
 */
async function changedUnit(root: string, base: string, signal: AbortSignal): Promise<ChangedUnit | "unchanged" | undefined> {
  const paths = await pathsFromBase(root, base);
  if (paths === undefined) return undefined;
  const changes = await fileChanges(root, base, paths.present, paths.listed);
  const weakened = typeof changes === "string" ? changes : await weakenedEvidence(changes, signal);
  const unchanged = paths.all.length === 0 && Array.isArray(weakened) && weakened.length === 0;
  return unchanged ? "unchanged" : { root, base, changed: paths.all, changes, weakened, unreadable: false };
}

/** A receipt retains declaration identity, never the local absolute authorization root. */
function shareableChecks(checks: ReadonlyMap<string, readonly ProjectChecks[]>): readonly ReceiptCheckPlan[] {
  return [...checks].map(([folder, projects]) => ({ folder, projects: projects.map(({ approval, ...project }) => ({ ...project,
    ...approval === undefined ? {} : { declaration: { hash: approval.hash } } })) }));
}

/** The contracts measured in the files that proved. */
interface Measured {
  readonly sources: readonly ProvedSource[];
  readonly strength: Awaited<ReturnType<typeof contractStrength>>;
}

/** What the model rung found: each model it checked, and the changed files with no header. */
interface ModelRung {
  readonly models: readonly ModelResult[];
  readonly unheaded: readonly string[];
}

/** A repository's models for the receipt, when the rung found any. */
function modelEvidence(rung: ModelRung | undefined): Pick<UnitEvidence, "models" | "unheaded"> {
  return { ...rung === undefined || rung.models.length === 0 ? {} : { models: rung.models },
    ...rung === undefined || rung.unheaded.length === 0 ? {} : { unheaded: rung.unheaded } };
}

/** Reconcile a check with the content being published, without retrying commands that may rewrite their own inputs. */
async function settledCheck<T extends { readonly evidence: Evidence; readonly verdict: UnitEvidence["tests"][number]["verdict"] }>(
  root: string, check: T): Promise<T> {
  if (await currentContent(root, check.evidence)) return check;
  return { ...check, verdict: "operator", evidence: { ...check.evidence, outcome: "not_started", invalidated: "content_changed",
    output: `${check.evidence.output.trimEnd()}\n\nEvidence is stale: checked content changed before the receipt settled; current content was not checked.` } };
}

/** The files `proofs` checked; a proof's `.dfy.gen` is the base `lsc regen` merges against, regenerated from the source the proof covers. */
function proofFiles(proofs: UnitEvidence["proofs"]): string[] {
  return proofs.flatMap(({ evidence }) => evidence.files.flatMap((path) => path.endsWith(".dfy") ? [path, `${path}.gen`] : [path]));
}

/**
 * What the run left in `unit`: its inventory and, since proving regenerates
 * each proof in place after the inventory was read, the files of `proofs`
 * that differ from the base.
 */
async function leftIn(unit: ChangedUnit, proofs: UnitEvidence["proofs"]): Promise<string[]> {
  const proving = new Set(proofFiles(proofs));
  if (proving.size === 0) return [...unit.changed];
  const regenerated = (await pathsFromBase(unit.root, unit.base))?.all.filter((path) => proving.has(path)) ?? [];
  return [...new Set([...unit.changed, ...regenerated])].sort();
}

/** The checkout's evidence for the receipt, attributed to the change as a diff. */
async function unitEvidence(unit: ChangedUnit, proofs: UnitEvidence["proofs"], rung: Pick<UnitEvidence, "tests" | "exercises"> | undefined,
  measured: Measured | undefined, models: ModelRung | undefined, signal: AbortSignal): Promise<Omit<ReceiptUnit, "folder">> {
  const settledProofs = await Promise.all(proofs.map((proof) => settledCheck(unit.root, proof)));
  const tests = await Promise.all((rung?.tests ?? []).map((test) => settledCheck(unit.root, test)));
  const exercises = await Promise.all((rung?.exercises ?? []).map(async (exercise) => {
    if (exercise.sourceEvidence === undefined || await currentContent(unit.root, exercise.sourceEvidence)) return exercise;
    return { ...exercise, sources: [], sourceEvidence: { ...exercise.sourceEvidence, outcome: "not_started" as const,
      invalidated: "content_changed" as const } };
  }));
  const settledModels = models === undefined ? undefined : { ...models,
    models: await Promise.all(models.models.map((model) => settledCheck(unit.root, model))) };
  const sources = (measured?.sources ?? []).filter(({ path }) => settledProofs.some((proof) => proof.path === path && proof.verdict === "proved"));
  const covered = new Set([...proofFiles(settledProofs.filter(({ verdict }) => verdict === "proved")),
    ...(settledModels?.models ?? []).flatMap(({ path, header }) => modelOwnFiles(path, header))]);
  const left = unit.unreadable ? [] : await leftIn(unit, settledProofs);
  const unproved = unprovedFiles(unit.changes, unit.changed, covered);
  return { repository: true,
    base: unit.base,
    specificationEvidence: { weakened: unit.weakened, contracts: (measured?.strength.contracts ?? []).filter(({ path }) => sources.some((source) => source.path === path)) },
    inherited: [], unmeasured: [], attribution: "diff",
    ...unproved.commentsOnly === undefined ? {} : { commentsOnly: unproved.commentsOnly },
    codeEvidence: { proofs: settledProofs, tests, exercises, ...modelEvidence(settledModels), unverified: unproved.unverified, uncovered: await uncovered(sources, unit.changes, unit.weakened, signal) },
    changed: unit.unreadable ? "unreadable" : await recordedChanges(unit.root, left),
    lines: unit.unreadable ? "unreadable" : await changeLines(unit.root, unit.base, left) };
}
/** A checkout to settle against a commit, with the project checks it may run. */
export interface DiffRequest {
  readonly cwd: string;
  /** The commit the change is measured from. */
  readonly base: string;
  readonly checks: readonly ProjectChecks[];
  /** Stops verification: the step running is stopped and awaited, and the receipt says it stopped. */
  readonly signal?: AbortSignal;
}

/** Fails once `signal` stopped, after the step that saw it has ended. */
function stopIf(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("verification stopped");
}

/**
 * The receipt for everything in `cwd` that differs from `base`, committed or
 * not, attributed to the change as a diff: every changed file with contracts
 * proved, then the owning projects' checks and the changed tests' exercise of
 * the change, then the strength of the contracts that proved, then the
 * models the change touched, each failure recorded rather than sent back.
 * No model is called, so contract comparison and open cases are disabled.
 * Nothing when nothing differs; a receipt that says it stopped, with what
 * the checkout holds, once `signal` stops it.
 */
export async function settleDiff({ cwd, base, checks: projects, signal = new AbortController().signal }: DiffRequest): Promise<Receipt | undefined> {
  const operations = new Operations();
  const startedAt = new Date().toISOString();
  const checksAtStart = shareableChecks(new Map([["", projects]])) ?? [];
  const requestContext: Receipt["requestContext"] = { requests: [] };
  try {
    const engine = await engineName();
    const run = { base, startedAt, engine, requestContext, requestReview: { ...noRequestReview, context: [] } };
    const read = await changedUnit(cwd, base, signal);
    stopIf(signal);
    if (read === "unchanged") return undefined;
    if (read === undefined) {
      return { version: 3, repository: false, ...run, settledAt: new Date().toISOString(), ...noEvidence,
        codeEvidence: { ...noEvidence.codeEvidence, checksAtStart } };
    }
    return await settledUnit(read, run, projects, checksAtStart, operations, signal);
  } catch (error) {
    if (!signal.aborted) throw error;
    return await stoppedReceipt(cwd, base, startedAt, requestContext, checksAtStart,
      `the operator stopped the run while Tesota verified it; ${cutShort(operations.unfinished())}`);
  }
}

/** Every rung for the one changed unit, and its receipt. */
async function settledUnit(unit: ChangedUnit, run: Pick<Receipt, "base" | "startedAt" | "engine" | "requestContext" | "requestReview">,
  projects: readonly ProjectChecks[], checksAtStart: readonly ReceiptCheckPlan[], operations: Operations, signal: AbortSignal): Promise<Receipt> {
  const ops = operations.forUnit("");
  const files = await contractFiles(unit.root, unit.changed, signal);
  stopIf(signal);
  // What LemmaScript launches for a file: `lsc regen`, then `lsc check` (`proveFile`).
  const spec = (path: string): OperationSpec => ({ method: "proof", unit: "", target: `lsc regen && lsc check --backend=dafny ${path}` });
  const planned = files.map((path) => ops.plan(spec(path)));
  const proofs: UnitEvidence["proofs"][number][] = [];
  for (const [k, path] of files.entries()) {
    const evidence = await ops.run(spec(path), () => proveFile(unit.root, path, signal), (proved) => proved.outcome, planned[k]);
    stopIf(signal);
    proofs.push({ path, evidence, verdict: gateVerdict(evidence.outcome, `${evidence.outcome}\n${evidence.output}`, []) });
  }
  let deadline: number | undefined;
  const rung = await testRung(unit.root, unit.base, unit.changed, signal, ops, { base: unit.base },
    projects, () => deadline ??= performance.now() + 120_000);
  stopIf(signal);
  const sources = await provedSources(unit.root, unit.base, proofs);
  // No model is called: contracts are measured by mutation alone.
  const strength = await contractStrength(sources, signal, ops);
  stopIf(signal);
  const models = await checkedModels(unit, ops, signal);
  const evidence = await operations.run({ method: "receipt", unit: "", target: "receipt" },
    () => unitEvidence(unit, proofs, rung, { sources, strength }, models, signal), () => "done");
  stopIf(signal);
  const requestReview: Receipt["requestReview"] = { kind: "model_opinion",
    openCases: { status: "disabled", reason: "the operator disabled open cases" }, context: [],
    contractComparison: combineComparisons([strength.contractComparison]) };
  return { version: 3, ...run, ...evidence, settledAt: new Date().toISOString(), requestReview,
    codeEvidence: { ...evidence.codeEvidence, checksAtStart } };
}

/** Each model the change touched, checked with TLC, and the changed model files that declare no header. */
async function checkedModels(unit: ChangedUnit, ops: OperationSink, signal: AbortSignal): Promise<ModelRung> {
  const planned = await plannedModels(unit.root, unit.changed);
  const models: ModelResult[] = [];
  for (const plan of planned.models) {
    if (!checksModel(plan.touched, false)) continue;
    const check = await checkModel(unit.root, plan.path, unit.changed, signal, ops);
    stopIf(signal);
    models.push({ ...check, verdict: gateVerdict(check.evidence.outcome, modelFailure(check), []) });
  }
  return { models, unheaded: planned.unheaded };
}

/**
 * The receipt for a stopped verification: nothing verified, why, and what
 * the checkout holds against the base, read and never checked, or why it
 * could not be read within the time limit.
 */
async function stoppedReceipt(cwd: string, base: string, startedAt: string, requestContext: Receipt["requestContext"],
  checksAtStart: readonly ReceiptCheckPlan[], reason: string): Promise<Receipt> {
  // A stuck Git or a slow drive must not hold the stop: past the limit the inventory is abandoned, and says so.
  const reading = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<Inventory>((resolve) => {
    timer = setTimeout(() => { resolve({ changed: "unreadable", lines: "unreadable", reason: "the inventory ran past its time limit" }); },
      STOP_INVENTORY_TIME_LIMIT_MS);
  });
  const inventory = await Promise.race([leftChanged(cwd, base, reading.signal), limit]);
  clearTimeout(timer);
  reading.abort();
  await gitStopped(reading.signal);
  return { version: 3, repository: true, base, startedAt, settledAt: new Date().toISOString(), engine: await engineName(), ...noEvidence,
    ...inventory, codeEvidence: { ...noEvidence.codeEvidence, checksAtStart }, stopped: reason,
    requestContext, requestReview: { ...noRequestReview, context: [] } };
}
