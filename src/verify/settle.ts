import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { changeLines } from "../change/change-lines.js";
import { type ChangeStatus, type ChangedFile, changedLines, type Moves } from "../change/diff-lines.js";
import { currentContent, type Evidence } from "../evidence/evidence.js";
import { git, gitOutput, gitStopped, pathBlobs } from "../change/git.js";
import { checkModel, plannedModels } from "../checks/models/model-check.js";
import { modelOwnFiles } from "../checks/models/model-files.js";
import { type OperationSink, type OperationSpec, Operations } from "../lib/operations.js";
import { owningProjects, type ProjectChecks } from "../checks/suites/projects.js";
import { uncoveredLines } from "../checks/proofs/proof-coverage.js";
import { contractStrength } from "../checks/proofs/proof-guarantees.js";
import { type CheckedEvidence, type ModelResult, noEvidence, type Receipt, type ReceiptFacts, type SelectedChecks } from "../receipt/receipt.js";
import { exerciseSourcePaths, exerciseTests, runCommands } from "../checks/suites/test-rung.js";
import { commentLines, type FileChange, isSourcePath, isTestPath, withGrammarComments } from "../change/file-changes.js";
import { needsContent, weakenedEvidence } from "../checks/weakening/weakening.js";
import { tesotaVersion } from "./version.js";
import { commandVerdict, gateVerdict } from "../receipt/gate-rule.js";
import { annotations, proofSources, proveFile } from "../checks/proofs/lemmascript-verifier.js";

/**
 * Settling a change: proving, testing, measuring and checking what differs
 * from a base, and the receipt that records it (`settleDiff`).
 */

async function gitPaths(root: string, args: readonly string[], signal?: AbortSignal): Promise<string[] | undefined> {
  return (await git(root, [...args, "-z"], undefined, signal))?.split("\0").filter((path) => path !== "");
}

/**
 * `git diff` from `base`, relative to the project, as this module reads it whatever the user's Git configuration. A file
 * moved with at least half its content kept is a rename, at Git's own default threshold, so a move that also rewrites its
 * imports stays one; the rename limit is Git's default too, set here so that `diff.renames` and `diff.renameLimit` change
 * nothing. Copies are not followed: a copy is new code at its path, proved there as any new file is. A move into or out of
 * the project's folder is a deletion and an addition, as `--relative` shows it.
 */
function diffFrom(base: string, ...options: string[]): string[] {
  return ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--find-renames=50%", "-l1000",
    "--relative", "--src-prefix=a/", "--dst-prefix=b/", ...options, base];
}

/**
 * Each changed file as the checkout holds it: the blob id Git would store for
 * its content, or null once deleted; `unreadable` when Git cannot tell. A pull
 * request's commit holds the receipt's content exactly where its blobs match
 * (`changedAfter`).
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

/** A tracked file that differs from the base, with how, and where the base holds it when the change moved it (`from`). */
type ListedFile = Pick<ChangedFile, "path" | "status"> & { readonly from?: string };

/**
 * Each tracked file that differs from the commit `base`, relative to the project, with its status; nothing when Git cannot
 * tell. A moved file is listed at its path now, modified, with its path at the base; `-z` writes a rename as its status
 * with a score, `R<score>`, then both paths.
 */
async function listedFromBase(root: string, base: string, signal?: AbortSignal): Promise<ListedFile[] | undefined> {
  const fields = (await git(root, [...diffFrom(base, "--name-status"), "-z"], undefined, signal))?.split("\0");
  if (fields === undefined) return undefined;
  const listed: ListedFile[] = [];
  for (let k = 0; k + 1 < fields.length;) {
    const status = fields[k] ?? "";
    if (status.startsWith("R")) {
      listed.push({ path: fields[k + 2] ?? "", status: "modified", from: fields[k + 1] ?? "" });
      k += 3;
    } else {
      listed.push({ path: fields[k + 1] ?? "", status: statuses[status] ?? "modified" });
      k += 2;
    }
  }
  return listed;
}

/** The diff from `base` of the files `listed` from it, or why the gate cannot read it. */
async function diffFromBase(root: string, base: string, listed: readonly ListedFile[]):
  Promise<ChangedFile[] | Exclude<ReceiptFacts["weakened"], readonly unknown[]>> {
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
 * file the base lacks, untracked, counts as added whole; a moved one is read
 * at the base where the base holds it.
 */
async function fileChanges(root: string, base: string, changed: readonly string[], listed: readonly ListedFile[]):
  Promise<FileChange[] | Exclude<ReceiptFacts["weakened"], readonly unknown[]>> {
  const diffed = await diffFromBase(root, base, listed);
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
  const read = await Promise.all(diffed.map(async (file): Promise<FileChange> => !needsContent(file) ? file
    : { ...file, content: await readIfPresent(join(root, file.path)), baseContent: await git(root, ["show", `${base}:./${file.moved?.from ?? file.path}`]),
      generated: await generated(file.path) }));
  return (await Promise.all([...read, ...whole].map(withGrammarComments))).sort((a, b) => a.path < b.path ? -1 : 1);
}

async function hasAnnotations(root: string, path: string): Promise<boolean> {
  try { return annotations(await readFile(join(root, path), "utf8")).length > 0; } catch { return false; }
}

/**
 * The changed TypeScript files with `//@` contracts, and those whose `.dfy`
 * proof changed, wherever LemmaScript keeps it (`proofSources`), since a
 * proof's hand-written lines are part of what it proves. A file moved
 * unchanged (`moves`) proves as it did at the base, when its `.dfy` moved
 * unchanged to where LemmaScript now keeps its proof.
 */
async function contractFiles(root: string, changed: readonly string[], moves: Moves, signal: AbortSignal): Promise<string[]> {
  const unchanged = (path: string): boolean => moves.get(path)?.unchanged === true;
  const typescript = (path: string): boolean => path.endsWith(".ts") && !path.endsWith(".d.ts");
  const sources = new Set(changed.filter((path) => typescript(path) && !unchanged(path)));
  // The sources moved unchanged whose `.dfy` moved unchanged with them.
  const carried = new Set<string>();
  // A source found already is not asked about again (`proofSources`).
  for (const path of changed.filter((changedPath) => /\.dfy(\.gen)?$/u.test(changedPath))) {
    for (const source of await proofSources(root, path, signal, sources)) {
      if (!unchanged(path) || !unchanged(source)) sources.add(source);
      else if (path.endsWith(".dfy")) carried.add(source);
    }
  }
  for (const path of changed.filter((changedPath) => typescript(changedPath) && unchanged(changedPath) && !carried.has(changedPath))) {
    sources.add(path);
  }
  const files: string[] = [];
  for (const path of [...sources].sort()) if (await hasAnnotations(root, path)) files.push(path);
  return files;
}

/**
 * The test rung: the commands of the projects that own the changed files
 * (`suggestChecks`, `owningProjects`) run on the change. A command that
 * fails runs on the base too (`runCommands`), and a failure the base already
 * had is `preexisting` (`commandVerdict`). When every command passes, each
 * changed or added test runs over the base, which shows whether it
 * exercises the change; a test moved unchanged (`moves`) is neither.
 */
async function testRung(root: string, base: string, changed: readonly string[], moves: Moves, signal: AbortSignal, ops: OperationSink,
  selected: readonly ProjectChecks[], sourceDeadline: () => number): Promise<Pick<ReceiptFacts, "tests" | "exercises">> {
  const projects = owningProjects(selected, changed);
  const tests = (await runCommands(root, projects, changed, signal, ops, base)).map((run) => ({ ...run,
    verdict: commandVerdict(run.evidence.outcome, run.origin?.cause === "preexisting") }));
  const passed = tests.every(({ evidence }) => evidence.outcome === "passed");
  // A snapshot or a fixture counts as a test for weakened evidence, but is not one a runner can run alone.
  const runnable = changed.filter((path) => isTestPath(path) && isSourcePath(path) && moves.get(path)?.unchanged !== true);
  const present = (await Promise.all(runnable.map(async (path) => await readIfPresent(join(root, path)) === undefined ? [] : [path]))).flat();
  const exercises = passed ? await exerciseTests(root, base, present, changed, moves, projects, signal, ops) : [];
  if (!passed || exercises.length === 0) return { tests, exercises };
  const source = await exerciseSourcePaths(root, base, present, changed, moves, selected, signal, ops, sourceDeadline());
  return { tests, exercises: exercises.map((exercise) => ({ ...exercise, ...source.get(exercise.path) })) };
}

/** The files that proved, as changed and at the base, where a moved one was (`moves`), whose contracts and covered lines the receipt measures. */
async function provedSources(root: string, base: string, proofs: ReceiptFacts["proofs"], moves: Moves): Promise<ProvedSource[]> {
  return Promise.all(proofs.filter(({ verdict }) => verdict === "passed").map(async ({ path, evidence }) => ({ path,
    checked: evidence.files, source: await readIfPresent(join(root, path)) ?? "",
    ...evidence.proofInfo === undefined ? {} : { proofInfo: evidence.proofInfo },
    baseSource: await git(root, ["show", `${base}:./${moves.get(path)?.from ?? path}`]) })));
}

type ProvedSource = { readonly path: string; readonly checked: readonly string[]; readonly source: string;
  readonly baseSource: string | undefined; readonly proofInfo?: NonNullable<Evidence["proofInfo"]> };

/** The changed lines of each TypeScript file that proved that no contract's proof covers (`uncoveredLines`). */
async function uncovered(sources: readonly ProvedSource[], changes: Awaited<ReturnType<typeof fileChanges>>,
  weakened: ReceiptFacts["weakened"], signal: AbortSignal): Promise<ReceiptFacts["uncovered"]> {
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
 * test files, files whose change holds no code (`onlyComments`) and the paths of moves that hold
 * none (`moved`); and whether no file's change held any.
 */
function unprovedFiles(changes: Awaited<ReturnType<typeof fileChanges>>, changed: readonly string[], moved: ReadonlySet<string>,
  covered: ReadonlySet<string>): Pick<ReceiptFacts, "unverified" | "commentsOnly"> {
  const read = typeof changes === "string" ? [] : changes;
  const unverified = changed.filter((path) => !covered.has(path) && !isTestPath(path) && !moved.has(path) &&
    !onlyComments(read.find((file) => file.path === path)));
  return read.length > 0 && read.every(onlyComments) ? { unverified, commentsOnly: true } : { unverified };
}

/** The checkout as it differs from the base: what changed, how, and what may weaken the evidence. */
interface Change {
  readonly root: string;
  readonly base: string;
  readonly changed: readonly string[];
  readonly changes: Awaited<ReturnType<typeof fileChanges>>;
  readonly moves: Moves;
  readonly weakened: ReceiptFacts["weakened"];
}

/**
 * The paths that differ from `base`: those present, untracked included, and with them the deleted and the paths moved
 * files left, from one listing of the tracked ones (`listed`). Nothing when Git cannot tell.
 */
export async function pathsFromBase(root: string, base: string, signal?: AbortSignal):
  Promise<{ present: string[]; all: string[]; listed: ListedFile[] } | undefined> {
  const listed = await listedFromBase(root, base, signal);
  const untracked = await gitPaths(root, ["ls-files", "--others", "--exclude-standard"], signal);
  if (listed === undefined || untracked === undefined) return undefined;
  const present = listed.filter(({ status }) => status !== "deleted").map(({ path }) => path);
  const left = listed.flatMap(({ from }) => from === undefined ? [] : [from]);
  return { present: [...new Set([...present, ...untracked])].sort(),
    all: [...new Set([...listed.map(({ path }) => path), ...left, ...untracked])].sort(), listed };
}

/** How long a stopped verification's inventory may read Git before the receipt says it ran past its limit. */
export const STOP_INVENTORY_TIME_LIMIT_MS: number = 30_000;

/** What a stopped verification found in the checkout, or why it could not be read. */
type Inventory = Pick<ReceiptFacts, "changed" | "lines" | "reason">;

/**
 * What a stopped verification found in the checkout, read and never run: each path
 * that differs from the base, deleted or untracked included, with its final
 * blob; `unreadable`, with why, when Git cannot tell, never an empty list.
 * `signal` stops its Git.
 */
async function leftChanged(root: string, base: string, signal: AbortSignal): Promise<Inventory> {
  const paths = (await pathsFromBase(root, base, signal))?.all;
  const changed = paths === undefined ? "unreadable" : await recordedChanges(root, paths, signal);
  if (changed === "unreadable") return { changed, lines: "unreadable", reason: "Git could not read what changed when verification stopped" };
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
async function changedFiles(root: string, base: string, signal: AbortSignal): Promise<Change | "unchanged" | undefined> {
  const paths = await pathsFromBase(root, base);
  if (paths === undefined) return undefined;
  const changes = await fileChanges(root, base, paths.present, paths.listed);
  const weakened = typeof changes === "string" ? changes : await weakenedEvidence(changes, signal);
  const unchanged = paths.all.length === 0 && Array.isArray(weakened) && weakened.length === 0;
  // A diff that could not be read shows no move unchanged.
  const moves: Moves = new Map(typeof changes === "string"
    ? paths.listed.flatMap(({ path, from }) => from === undefined ? [] : [[path, { from, unchanged: false }] as const])
    : changes.flatMap(({ path, moved }) => moved === undefined ? [] : [[path, moved] as const]));
  return unchanged ? "unchanged" : { root, base, changed: paths.all, changes, moves, weakened };
}

/** A receipt retains declaration identity, never the local absolute authorization root. */
function shareableChecks(projects: readonly ProjectChecks[]): SelectedChecks[] {
  return projects.map(({ approval, ...project }) => ({ ...project, ...approval === undefined ? {} : { declaration: { hash: approval.hash } } }));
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
function modelEvidence(rung: ModelRung | undefined): Pick<ReceiptFacts, "models" | "unheaded"> {
  return { ...rung === undefined || rung.models.length === 0 ? {} : { models: rung.models },
    ...rung === undefined || rung.unheaded.length === 0 ? {} : { unheaded: rung.unheaded } };
}

/** Reconcile a check with the content being published, without retrying commands that may rewrite their own inputs. */
async function settledCheck<T extends { readonly evidence: Evidence; readonly verdict: ReceiptFacts["tests"][number]["verdict"] }>(
  root: string, check: T): Promise<T> {
  if (await currentContent(root, check.evidence)) return check;
  return { ...check, verdict: "not_run", evidence: { ...check.evidence, outcome: "not_started", invalidated: "content_changed",
    output: `${check.evidence.output.trimEnd()}\n\nEvidence is stale: checked content changed before the receipt settled; current content was not checked.` } };
}

/** The files `proofs` checked; a proof's `.dfy.gen` is the base `lsc regen` merges against, regenerated from the source the proof covers. */
function proofFiles(proofs: ReceiptFacts["proofs"]): string[] {
  return proofs.flatMap(({ evidence }) => evidence.files.flatMap((path) => path.endsWith(".dfy") ? [path, `${path}.gen`] : [path]));
}

/**
 * What verification left in the checkout: its inventory and, since proving
 * regenerates each proof in place after the inventory was read, the files of
 * `proofs` that differ from the base.
 */
async function leftIn(change: Change, proofs: ReceiptFacts["proofs"]): Promise<string[]> {
  const proving = new Set(proofFiles(proofs));
  if (proving.size === 0) return [...change.changed];
  const regenerated = (await pathsFromBase(change.root, change.base))?.all.filter((path) => proving.has(path)) ?? [];
  return [...new Set([...change.changed, ...regenerated])].sort();
}

/** The checkout's evidence for the receipt. */
async function recordedEvidence(change: Change, proofs: ReceiptFacts["proofs"], rung: Pick<ReceiptFacts, "tests" | "exercises">,
  measured: Measured, models: ModelRung, signal: AbortSignal): Promise<CheckedEvidence> {
  const settledProofs = await Promise.all(proofs.map((proof) => settledCheck(change.root, proof)));
  const tests = await Promise.all(rung.tests.map((test) => settledCheck(change.root, test)));
  const exercises = await Promise.all(rung.exercises.map(async (exercise) => {
    if (exercise.sourceEvidence === undefined || await currentContent(change.root, exercise.sourceEvidence)) return exercise;
    return { ...exercise, sources: [], sourceEvidence: { ...exercise.sourceEvidence, outcome: "not_started" as const,
      invalidated: "content_changed" as const } };
  }));
  const settledModels = { ...models, models: await Promise.all(models.models.map((model) => settledCheck(change.root, model))) };
  const sources = measured.sources.filter(({ path }) => settledProofs.some((proof) => proof.path === path && proof.verdict === "passed"));
  const covered = new Set([...proofFiles(settledProofs.filter(({ verdict }) => verdict === "passed")),
    ...settledModels.models.flatMap(({ path, header }) => modelOwnFiles(path, header))]);
  const left = await leftIn(change, settledProofs);
  // Where a moved file was, and where it is when it moved unchanged, unless a proof checked it there.
  const attempted = new Set(settledProofs.flatMap(({ evidence }) => evidence.files));
  const moved = new Set([...change.moves].flatMap(([path, { from, unchanged }]) => unchanged ? [path, from] : [from])
    .filter((path) => !attempted.has(path)));
  const unproved = unprovedFiles(change.changes, change.changed, moved, covered);
  return {
    specificationEvidence: { weakened: change.weakened, contracts: measured.strength.filter(({ path }) => sources.some((source) => source.path === path)) },
    ...unproved.commentsOnly === undefined ? {} : { commentsOnly: unproved.commentsOnly },
    codeEvidence: { proofs: settledProofs, tests, exercises, ...modelEvidence(settledModels), unverified: unproved.unverified, uncovered: await uncovered(sources, change.changes, change.weakened, signal) },
    changed: await recordedChanges(change.root, left),
    lines: await changeLines(change.root, change.base, left) };
}

/** A checkout to settle against a commit, with the project checks it may run. */
interface DiffOptions {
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
 * not: every changed file with contracts proved, then the owning projects'
 * checks and the changed tests' exercise of the change, then the strength of
 * the contracts that proved, then the models the change touched, each failure
 * recorded as it ended. No model is called. Nothing when nothing differs; a
 * receipt that says it stopped, with what the checkout holds, once `signal`
 * stops it.
 */
export async function settleDiff({ cwd, base, checks: projects, signal = new AbortController().signal }: DiffOptions): Promise<Receipt | undefined> {
  const operations = new Operations();
  const startedAt = new Date().toISOString();
  const selectedChecks = shareableChecks(projects);
  try {
    const run = { base, startedAt, tesotaVersion: await tesotaVersion() };
    const read = await changedFiles(cwd, base, signal);
    stopIf(signal);
    if (read === "unchanged") return undefined;
    if (read === undefined) {
      return { version: 4, ...run, settledAt: new Date().toISOString(), ...noEvidence, reason: "Git could not read what differs from the base",
        codeEvidence: { ...noEvidence.codeEvidence, selectedChecks } };
    }
    return await settledChange(read, run, projects, selectedChecks, operations, signal);
  } catch (error) {
    if (!signal.aborted) throw error;
    return await stoppedReceipt(cwd, base, startedAt, selectedChecks,
      `verification was stopped before it finished; ${cutShort(operations.unfinished())}`);
  }
}

/** Every rung for the change, and its receipt. */
async function settledChange(change: Change, run: Pick<Receipt, "base" | "startedAt" | "tesotaVersion">,
  projects: readonly ProjectChecks[], selectedChecks: readonly SelectedChecks[], operations: Operations, signal: AbortSignal): Promise<Receipt> {
  const files = await contractFiles(change.root, change.changed, change.moves, signal);
  stopIf(signal);
  // What LemmaScript launches for a file: `lsc regen`, then `lsc check` (`proveFile`).
  const spec = (path: string): OperationSpec => ({ method: "proof", target: `lsc regen && lsc check --backend=dafny ${path}` });
  const planned = files.map((path) => operations.plan(spec(path)));
  const proofs: ReceiptFacts["proofs"][number][] = [];
  for (const [k, path] of files.entries()) {
    const evidence = await operations.run(spec(path), () => proveFile(change.root, path, signal), (proved) => proved.outcome, planned[k]);
    stopIf(signal);
    proofs.push({ path, evidence, verdict: gateVerdict(evidence.outcome) });
  }
  let deadline: number | undefined;
  const rung = await testRung(change.root, change.base, change.changed, change.moves, signal, operations,
    projects, () => deadline ??= performance.now() + 120_000);
  stopIf(signal);
  const sources = await provedSources(change.root, change.base, proofs, change.moves);
  // No model is called: contracts are measured by mutation alone.
  const strength = await contractStrength(sources, signal, operations);
  stopIf(signal);
  const models = await checkedModels(change, operations, signal);
  const evidence = await operations.run({ method: "receipt", target: "receipt" },
    () => recordedEvidence(change, proofs, rung, { sources, strength }, models, signal), () => "done");
  stopIf(signal);
  return { version: 4, ...run, ...evidence, settledAt: new Date().toISOString(),
    codeEvidence: { ...evidence.codeEvidence, selectedChecks } };
}

/** Each model the change touched, checked with TLC, and the changed model files that declare no header. */
async function checkedModels(change: Change, ops: OperationSink, signal: AbortSignal): Promise<ModelRung> {
  const planned = await plannedModels(change.root, change.changed);
  const models: ModelResult[] = [];
  for (const plan of planned.models) {
    if (!plan.touched) continue;
    const check = await checkModel(change.root, plan.path, change.changed, signal, ops);
    stopIf(signal);
    models.push({ ...check, verdict: gateVerdict(check.evidence.outcome) });
  }
  return { models, unheaded: planned.unheaded };
}

/**
 * The receipt for a stopped verification: nothing verified, why, and what
 * the checkout holds against the base, read and never checked, or why it
 * could not be read within the time limit.
 */
async function stoppedReceipt(cwd: string, base: string, startedAt: string, selectedChecks: readonly SelectedChecks[], reason: string): Promise<Receipt> {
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
  return { version: 4, base, startedAt, settledAt: new Date().toISOString(), tesotaVersion: await tesotaVersion(), ...noEvidence,
    ...inventory, codeEvidence: { ...noEvidence.codeEvidence, selectedChecks }, stopped: reason };
}
