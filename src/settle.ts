import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type ChangeStatus, type ChangedFile, changedLines } from "./diff-lines.js";
import { currentContent, type Evidence } from "./evidence.js";
import { engineName } from "./engine-name.js";
import { git, gitOutput, gitStopped } from "./git.js";
import type { ModelCheck } from "./model-check.js";
import { modelOwnFiles } from "./model-files.js";
import { type AttemptEnd, GateOperations, type OperationSink, type OperationSpec } from "./operations.js";
import { owningProjects, type ProjectChecks } from "./projects.js";
import { type ModelResult, noEvidence, noRequestReview, type Receipt, type ReceiptCheckPlan, type ReceiptUnit, type UnitEvidence } from "./receipt.js";
import { attributionResolved, captureFingerprint, compareFingerprints, type Fingerprint, historyFacts, pathBlobs } from "./request-fingerprint.js";
import type { Against, CommandRun } from "./test-rung.js";
import type { FileChange } from "./verification-changes.js";
import { commandVerdict, gateVerdict, verificationRequired } from "./verification/gate-rule.js";
import { annotations, proofSources, proveFile } from "./verification/lemmascript-verifier.js";
import { checksModel } from "./verification/model-rule.js";

/**
 * Settling a change: proving, testing, measuring and checking what differs
 * from a base, and the receipt that records it. `settleDiff` settles a
 * checkout against a commit in one pass, with nothing sent back; the gate
 * (`gate.ts`) runs the same steps in rounds with an agent.
 */

/** How the receipt attributes the change: `diff` when the caller states it is everything that differs from the base. */
export type Attribution = "diff" | undefined;

/**
 * The gate's checks, and Effect, which runs them, once a run has first settled
 * (`gate-checks.ts`): settling loads them before anything uses them, so
 * neither weighs on a session that has not settled yet.
 */
let loaded: typeof import("./gate-checks.js") | undefined;
export async function loadChecks(): Promise<void> {
  loaded ??= await import("./gate-checks.js");
}
export function checks(): typeof import("./gate-checks.js") {
  if (loaded === undefined) throw new Error("The gate used its checks before settling loaded them.");
  return loaded;
}
export async function gitPaths(root: string, args: readonly string[], signal?: AbortSignal): Promise<string[] | undefined> {
  return (await git(root, [...args, "-z"], undefined, signal))?.split("\0").filter((path) => path !== "");
}

/** `git diff` from `base`, relative to the project, as this module reads it whatever the operator's Git configuration. */
export function diffFrom(base: string, ...options: string[]): string[] {
  return ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames",
    "--relative", "--src-prefix=a/", "--dst-prefix=b/", ...options, base];
}

/**
 * The files under `root` that differ from the commit `base` or are
 * untracked, relative to it; every tracked file when `base` is null, before
 * the repository's first commit. A commit made since `base` hides nothing.
 * Deleted files are left out, and so is everything outside a Git repository
 * (`undefined`), or once `signal` stops Git.
 */
export async function changedFiles(root: string, base: string | null, signal?: AbortSignal): Promise<string[] | undefined> {
  return (await pathsFromBase(root, base, signal))?.present;
}

/**
 * Each file changed during the request, as the run leaves it: the blob id Git would
 * store for its content, or null once deleted; `unreadable` when Git cannot
 * tell. A pull request's commit holds the receipt's content exactly where its
 * blobs match (`changedAfter`).
 */
export async function recordedChanges(root: string, changed: readonly string[], signal?: AbortSignal): Promise<Receipt["changed"]> {
  const prefix = await git(root, ["rev-parse", "--show-prefix"], undefined, signal);
  if (prefix === undefined) return "unreadable";
  const blobs = await pathBlobs(root, changed, prefix.trimEnd(), signal);
  return blobs === undefined ? "unreadable" : [...blobs].map(([path, blob]) => ({ path, blob }))
    .sort((a, b) => a.path < b.path ? -1 : 1);
}

export async function readIfPresent(path: string): Promise<string | undefined> {
  try { return await readFile(path, "utf8"); } catch { return undefined; }
}

export const statuses: Readonly<Record<string, ChangeStatus>> = { A: "added", D: "deleted" };

/** A tracked file that differs from the base, with how. */
export type ListedFile = Pick<ChangedFile, "path" | "status">;

/** Each tracked file that differs from the commit `base`, relative to the project, with its status; nothing when Git cannot tell. */
export async function listedFromBase(root: string, base: string, signal?: AbortSignal): Promise<ListedFile[] | undefined> {
  const fields = (await git(root, [...diffFrom(base, "--name-status"), "-z"], undefined, signal))?.split("\0");
  if (fields === undefined) return undefined;
  const listed: ListedFile[] = [];
  for (let k = 0; k + 1 < fields.length; k += 2) {
    listed.push({ path: fields[k + 1] ?? "", status: statuses[fields[k] ?? ""] ?? "modified" });
  }
  return listed;
}

/** The diff from `base` of the files `listed` from it, or why the gate cannot read it. */
export async function diffFromBase(root: string, base: string, listed: readonly ListedFile[]):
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
export async function fileChanges(root: string, base: string | null, changed: readonly string[], listed: readonly ListedFile[]):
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
  const read = await Promise.all(diffed.map(async (file): Promise<FileChange> => base === null || !checks().needsContent(file) ? file
    : { ...file, content: await readIfPresent(join(root, file.path)), baseContent: await git(root, ["show", `${base}:./${file.path}`]),
      generated: await generated(file.path) }));
  return (await Promise.all([...read, ...whole].map(checks().withGrammarComments))).sort((a, b) => a.path < b.path ? -1 : 1);
}

export async function hasAnnotations(root: string, path: string): Promise<boolean> {
  try { return annotations(await readFile(join(root, path), "utf8")).length > 0; } catch { return false; }
}

/**
 * The changed TypeScript files with `//@` contracts, and those whose `.dfy`
 * proof changed, wherever LemmaScript keeps it (`proofSources`), since a
 * proof's hand-written lines are part of what it proves.
 */
export async function contractFiles(root: string, changed: readonly string[], signal: AbortSignal): Promise<string[]> {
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
 * What a failing command's correction must change before it goes back
 * again: the set of tests that fail, read from the JUnit reports it wrote;
 * the command itself when it wrote none, so that it goes back once, since a
 * run's output varies and cannot show a correction repeating a failure.
 */
export function testFailure({ command, failingTests }: CommandRun): string {
  return failingTests === undefined ? command : `failing tests:\n${failingTests.join("\n")}`;
}

/** Repair history belongs to an invocation contract, rather than every check sharing its command text. */
export function commandIdentity({ command, declaration }: CommandRun): string {
  return JSON.stringify([command, declaration]);
}

/**
 * The test rung, once no proof goes back: the commands of the projects
 * that own the changed files (`suggestChecks`, `owningProjects`) run on the
 * change. A command that fails runs on the base too (`runCommands`), and a
 * failure the base already had stays from the agent (`commandVerdict`);
 * any other goes back until it repeats one already sent back (`testFailure`). When every
 * command passes, each changed or added test runs over the request's base,
 * which shows whether it exercises the change.
 */
export async function testRung(root: string, base: string | null, changed: readonly string[],
  sentBack: ReadonlyMap<string, readonly string[]>, signal: AbortSignal, ops: OperationSink,
  env: Readonly<Record<string, string>> | undefined, attributable: boolean, against: Against,
  admitted: readonly ProjectChecks[], sourceDeadline: () => number): Promise<Pick<UnitEvidence, "tests" | "exercises">> {
  const projects = owningProjects(admitted, changed);
  const tests = (await checks().runCommands(root, projects, changed, signal, ops, env, against)).map((run) => ({ ...run,
    verdict: commandVerdict(run.evidence.outcome, testFailure(run), sentBack.get(commandIdentity(run)) ?? [], run.origin?.cause === "preexisting") }));
  const passed = tests.every(({ evidence }) => evidence.outcome === "passed");
  // A snapshot or a fixture counts as a test for weakened evidence, but is not one a runner can run alone.
  const runnable = changed.filter((path) => checks().isTestPath(path) && checks().isSourcePath(path));
  const present = (await Promise.all(runnable.map(async (path) => await readIfPresent(join(root, path)) === undefined ? [] : [path]))).flat();
  const exercises = attributable && passed && base !== null ? await checks().exerciseTests(root, base, present, changed, projects, signal, ops, env) : [];
  if (!attributable || !passed || base === null || exercises.length === 0) return { tests, exercises };
  if ("unfaithful" in against) {
    const sources = changed.filter((path) => checks().isSourcePath(path) && !checks().isTestPath(path));
    return { tests, exercises: exercises.map((exercise) => ({ ...exercise, sources: [],
      sourceGaps: sources.map((path) => ({ path, reason: against.unfaithful })) })) };
  }
  const source = await checks().exerciseSourcePaths(root, base, present, changed, admitted, signal, ops, env, sourceDeadline());
  return { tests, exercises: exercises.map((exercise) => ({ ...exercise, ...source.get(exercise.path) })) };
}

/**
 * What goes back to the agent for a failing command: the tests its reports
 * name, why Tesota can't tell whether the changes cause it when it can't,
 * then the end of its output.
 */
export function failingReport({ command, declaration, failingTests, evidence, origin }: CommandRun): string {
  const names = failingTests === undefined || failingTests.length === 0 ? ""
    : `These tests fail:\n${failingTests.map((name) => `  ${name}`).join("\n")}\n\n`;
  const unknown = origin?.cause === "unknown" ? `Tesota can't tell whether your changes cause it: ${origin.reason}.\n\n` : "";
  const selected = declaration === undefined ? "" : `Declared check ${declaration.index + 1} in .tesota/checks.json.\n\n`;
  return `Tesota: \`${command}\` fails with your changes.\n\n${selected}${unknown}${names}${evidence.output.trimEnd()}`;
}

/** What a unit's failing commands are compared with: its base, or why a run there would not show the request's start. */
export function comparedWith(unit: ChangedUnit, attributable: boolean): Against {
  if (unit.base === null) return { unfaithful: "there is no base to run it on" };
  if (unit.snapshot !== undefined) return { unfaithful: "the folder is no Git repository, so its start can't be checked out to run it on" };
  if (!attributable) return { unfaithful: "other work moved the repository during the request, so the base may not be its start" };
  if (unit.inherited.length > 0) return { unfaithful: `the request started with changes the base doesn't hold: ${unit.inherited.join(", ")}` };
  return { base: unit.base };
}

/** The files that proved, as changed and at the request's base, whose contracts and covered lines the receipt measures. */
export async function provedSources(root: string, base: string | null, proofs: UnitEvidence["proofs"]): Promise<ProvedSource[]> {
  return Promise.all(proofs.filter(({ verdict }) => verdict === "proved").map(async ({ path, evidence }) => ({ path,
    checked: evidence.files, source: await readIfPresent(join(root, path)) ?? "",
    ...evidence.proofInfo === undefined ? {} : { proofInfo: evidence.proofInfo },
    baseSource: base === null ? undefined : await git(root, ["show", `${base}:./${path}`]) })));
}

export type ProvedSource = { readonly path: string; readonly checked: readonly string[]; readonly source: string;
  readonly baseSource: string | undefined; readonly proofInfo?: NonNullable<Evidence["proofInfo"]> };

/** The changed lines of each TypeScript file that proved that no contract's proof covers (`uncoveredLines`). */
export async function uncovered(sources: readonly ProvedSource[], changes: Awaited<ReturnType<typeof fileChanges>>,
  weakened: UnitEvidence["weakened"], signal: AbortSignal): Promise<UnitEvidence["uncovered"]> {
  if (typeof changes === "string" || typeof weakened === "string") return [];
  const byPath = new Map(changes.map((change) => [change.path, change]));
  return (await Promise.all(sources.map(async ({ path, checked, source, baseSource, proofInfo }) => {
    const change = byPath.get(path);
    return change === undefined || !path.endsWith(".ts") ? [] : [await checks().uncoveredLines(change, checked, source, baseSource, weakened, proofInfo, signal)];
  }))).flat();
}

/**
 * Whether a file's change holds no code: it added or removed lines, and each
 * is blank or only a comment (`commentLines`). A file whose lines Git did
 * not show, binary or with a change too large to read, may hold code.
 */
export function onlyComments(change: FileChange | undefined): boolean {
  if (change === undefined) return false;
  const comments = checks().commentLines(change);
  const blank = ({ text }: { text: string }): boolean => text.trim() === "";
  return change.added.length + change.removed.length > 0 && change.added.every((line) => blank(line) || comments.added(line)) &&
    change.removed.every((line) => blank(line) || comments.removed(line));
}

/**
 * The changed files no proof or model check accounts for (`covered`), other than
 * test files and files whose change holds no code (`onlyComments`), and whether no file's
 * change held any.
 */
export function unprovedFiles(changes: Awaited<ReturnType<typeof fileChanges>>, changed: readonly string[],
  covered: ReadonlySet<string>): Pick<UnitEvidence, "unverified" | "commentsOnly"> {
  const read = typeof changes === "string" ? [] : changes;
  const unverified = changed.filter((path) => !covered.has(path) && !checks().isTestPath(path) &&
    !onlyComments(read.find((file) => file.path === path)));
  return read.length > 0 && read.every(onlyComments) ? { unverified, commentsOnly: true } : { unverified };
}
export interface ChangedUnit {
  readonly folder: string;
  readonly root: string;
  readonly base: string | null;
  readonly snapshot?: { readonly tooLarge: readonly string[] };
  readonly changed: readonly string[];
  readonly changes: Awaited<ReturnType<typeof fileChanges>>;
  readonly weakened: UnitEvidence["weakened"];
  readonly unreadable: boolean;
  readonly inherited: Receipt["inherited"];
  readonly unmeasured: Receipt["unmeasured"];
  readonly startState?: Receipt["startState"];
  readonly endState?: Receipt["endState"];
}

/**
 * The paths that differ from H: those present, untracked included, and with them the deleted, from one listing
 * of the tracked ones (`listed`); every tracked file, as added, when H is null. Nothing when Git cannot tell.
 */
export async function pathsFromBase(root: string, base: string | null, signal?: AbortSignal):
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

/** The whole diff against H, including deletions, for weakening even where attribution excludes inherited paths. */
export async function changesFromBase(root: string, base: string | null): Promise<{
  paths: string[]; changes: Awaited<ReturnType<typeof fileChanges>>;
} | undefined> {
  const paths = await pathsFromBase(root, base);
  return paths === undefined ? undefined : { paths: paths.all, changes: await fileChanges(root, base, paths.present, paths.listed) };
}

/** How long a stopped run's inventory may read Git before the receipt says it ran past its limit. */
export const STOP_INVENTORY_TIME_LIMIT_MS: number = 30_000;

/** What a stopped run left in one unit, or why it could not be read. */
export type Inventory = Pick<UnitEvidence, "changed" | "lines" | "reason"> & Partial<Pick<UnitEvidence, "inherited" | "unmeasured" | "startState" | "endState">>;

/**
 * What a stopped run left in the unit at `folder`, read and never
 * run: each path changed, deleted or untracked as the request's captures
 * attribute it, with its final blob and the captures' limits; `unreadable`,
 * with why, when Git cannot tell, never an empty list. `signal` stops its Git.
 */
export async function leftChanged(cwd: string, folder: string, base: string | null, fingerprint: Fingerprint | undefined, startedAt: string,
  refs: readonly string[] | undefined, signal: AbortSignal): Promise<Inventory> {
  const root = join(cwd, folder);
  const captured = fingerprint === undefined ? undefined : await fingerprintedUnit(root, base, fingerprint, startedAt, refs, signal);
  const attribution = captured?.attribution ?? { eligible: true, changed: undefined, inherited: [], unmeasured: [] };
  const start = captured?.facts.startState;
  const end = captured?.facts.endState;
  const facts = { inherited: attribution.inherited, unmeasured: attribution.unmeasured,
    ...start === undefined ? {} : { startState: start }, ...end === undefined ? {} : { endState: end } };
  const paths = !attribution.eligible ? [] : attribution.changed ?? (await pathsFromBase(root, base, signal))?.all;
  const changed = paths === undefined ? "unreadable"
    : await recordedChanges(root, paths.filter((path) => !attribution.unmeasured.some((item) => item.path === path)), signal);
  if (changed === "unreadable") {
    return { ...facts, changed, lines: "unreadable",
      reason: end?.status === "unknown" ? end.reason : "Git could not read what changed when the run stopped" };
  }
  return { ...facts, changed, lines: await checks().changeLines(root, base, changed.map(({ path }) => path), signal) };
}
/** What a stop cut short, as the receipt says it: no check runs after a stop, and none runs again. */
export function cutShort({ interrupted, notStarted }: ReturnType<GateOperations["unfinished"]>): string {
  return [...interrupted.length === 0 ? [] : [`interrupted: ${interrupted.join(", ")}`],
    ...notStarted.length === 0 ? [] : [`not started: ${notStarted.join(", ")}`], "no later check ran"].join("; ");
}

/** Each capture's facts and the committed paths since H; an unknown capture keeps verification against H. */
export async function fingerprintedUnit(root: string, base: string | null, start: Fingerprint, startedAt: string,
  refs: readonly string[] | undefined, signal?: AbortSignal): Promise<{
  attribution: ReturnType<typeof compareFingerprints>;
  facts: Pick<ChangedUnit, "startState" | "endState">;
}> {
  let end = await captureFingerprint(root, signal);
  const committed = end.status !== "known" || end.head === null ? []
    : base === null ? await gitPaths(root, ["ls-tree", "-r", "--name-only", end.head], signal)
      // A commit compared with itself has no changes.
      : end.head === base ? [] : await gitPaths(root, [...diffFrom(base, "--name-only"), end.head], signal);
  if (committed === undefined) end = { status: "unknown", reason: "Git could not read the files committed since the admission base" };
  const compared = compareFingerprints(start, end, committed ?? []);
  const history = end.status === "known" && end.head !== base ? await historyFacts(root, base, start, end, startedAt, refs, signal) : undefined;
  const facts = { startState: start.status === "unknown" ? start : { status: "known" as const, head: start.head },
    endState: end.status === "unknown" ? end : { status: "known" as const, head: end.head, ...history === undefined ? {} : { history } } };
  return { attribution: { ...compared, eligible: compared.eligible || !attributionResolved(base, facts.startState, facts.endState, true) }, facts };
}

/**
 * The unit at `folder` as the request changed it from `base`, a commit or,
 * given what it left out (`tooLarge`), a snapshot; `unchanged` when it
 * changed nothing, and nothing when Git cannot read it.
 */
export async function changedUnit(cwd: string, folder: string, base: string | null, tooLarge: readonly string[] | undefined,
  fingerprint: Fingerprint | undefined, startedAt: string, refs: readonly string[] | undefined, signal: AbortSignal, required: boolean):
  Promise<ChangedUnit | "unchanged" | undefined> {
  const root = join(cwd, folder);
  const captured = fingerprint === undefined ? undefined : await fingerprintedUnit(root, base, fingerprint, startedAt, refs);
  const attribution = captured?.attribution ?? { eligible: true, changed: undefined, inherited: [], unmeasured: [] };
  if (!attribution.eligible) return "unchanged";
  const whole = await changesFromBase(root, base);
  if (whole === undefined && captured === undefined) return undefined;
  const changed = (attribution.changed ?? whole?.paths ?? [])
    .filter((path) => !attribution.unmeasured.some((item) => item.path === path));
  const full = whole?.changes ?? "unreadable";
  const weakened = typeof full === "string" ? full : await checks().weakenedEvidence(full, signal);
  const changes = typeof full === "string" ? full : full.filter(({ path }) => changed.includes(path));
  const unchanged = fingerprint === undefined && changed.length === 0 && Array.isArray(weakened) && weakened.length === 0;
  return verificationRequired(!unchanged, required) ? { folder, root, base, changed, changes, weakened, unreadable: whole === undefined,
      inherited: attribution.inherited, unmeasured: attribution.unmeasured, ...captured?.facts,
      ...tooLarge === undefined ? {} : { snapshot: { tooLarge } } } : "unchanged";
}

/** A receipt retains declaration identity, never the local absolute authorization root. */
export function shareableChecks(checks: ReadonlyMap<string, readonly ProjectChecks[]> | undefined): readonly ReceiptCheckPlan[] | undefined {
  return checks === undefined ? undefined : [...checks].map(([folder, projects]) => ({ folder, projects: projects.map(({ approval, ...project }) => ({ ...project,
    ...approval === undefined ? {} : { declaration: { hash: approval.hash } } })) }));
}

/** What `measure` found in one repository. */
export interface Measured {
  readonly sources: readonly ProvedSource[];
  readonly strength: Awaited<ReturnType<typeof import("./proof-guarantees.js").contractStrength>>;
}

/** What the model rung found in one repository: each model it checked or kept, and the changed files with no header. */
export interface ModelRung {
  readonly models: readonly ModelResult[];
  readonly unheaded: readonly string[];
}

/** Graph manifests link the session and evidence; the receipt does not acquire capture fields. */
export function receiptModel(model: ModelResult): ModelResult {
  const { capture: _capture, ...receipt } = model;
  return { ...receipt, faults: model.faults.map(({ capture: _faultCapture, ...fault }) => fault) };
}

/** A repository's models for the receipt, when the rung found any. */
export function modelEvidence(rung: ModelRung | undefined): Pick<UnitEvidence, "models" | "unheaded"> {
  return { ...rung === undefined || rung.models.length === 0 ? {} : { models: rung.models.map(receiptModel) },
    ...rung === undefined || rung.unheaded.length === 0 ? {} : { unheaded: rung.unheaded } };
}

/** Reconcile a check with the content being published, without retrying commands that may rewrite their own inputs. */
export async function settledCheck<T extends { readonly evidence: Evidence; readonly verdict: UnitEvidence["tests"][number]["verdict"] }>(
  root: string, check: T): Promise<T> {
  if (await currentContent(root, check.evidence)) return check;
  return { ...check, verdict: "operator", evidence: { ...check.evidence, outcome: "not_started", invalidated: "content_changed",
    output: `${check.evidence.output.trimEnd()}\n\nEvidence is stale: checked content changed before the receipt settled; current content was not checked.` } };
}

/** The files `proofs` checked; a proof's `.dfy.gen` is the base `lsc regen` merges against, regenerated from the source the proof covers. */
export function proofFiles(proofs: UnitEvidence["proofs"]): string[] {
  return proofs.flatMap(({ evidence }) => evidence.files.flatMap((path) => path.endsWith(".dfy") ? [path, `${path}.gen`] : [path]));
}

/**
 * What the run left in `unit`: its inventory and, since proving regenerates
 * each proof in place after the inventory was read, the files of `proofs`
 * that differ from the base.
 */
export async function leftIn(unit: ChangedUnit, proofs: UnitEvidence["proofs"]): Promise<string[]> {
  const proving = new Set(proofFiles(proofs));
  if (proving.size === 0) return [...unit.changed];
  const regenerated = (await pathsFromBase(unit.root, unit.base))?.all.filter((path) => proving.has(path)) ?? [];
  return [...new Set([...unit.changed, ...regenerated])].sort();
}

/** The attribution the caller stated, as the receipt records it; nothing when history decides it. */
export function statedAttribution(attribution: Attribution): Pick<UnitEvidence, "attribution"> {
  return attribution === undefined ? {} : { attribution };
}

/** One repository's evidence for the receipt, in its own terms. */
export async function unitEvidence(unit: ChangedUnit, attribution: Attribution, proofs: UnitEvidence["proofs"], rung: Pick<UnitEvidence, "tests" | "exercises"> | undefined,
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
  return { repository: unit.snapshot === undefined,
    ...unit.snapshot === undefined ? {} : { snapshot: true, ...unit.snapshot.tooLarge.length === 0 ? {} : { tooLarge: unit.snapshot.tooLarge } },
    base: unit.base,
    specificationEvidence: { weakened: unit.weakened, contracts: (measured?.strength.contracts ?? []).filter(({ path }) => sources.some((source) => source.path === path)) },
    inherited: unit.inherited, unmeasured: unit.unmeasured,
    ...unit.startState === undefined ? {} : { startState: unit.startState },
    ...unit.endState === undefined ? {} : { endState: unit.endState },
    ...statedAttribution(attribution),
    ...unproved.commentsOnly === undefined ? {} : { commentsOnly: unproved.commentsOnly },
    codeEvidence: { proofs: settledProofs, tests, exercises, ...modelEvidence(settledModels), unverified: unproved.unverified, uncovered: await uncovered(sources, unit.changes, unit.weakened, signal) },
    changed: unit.unreadable ? "unreadable" : await recordedChanges(unit.root, left),
    lines: unit.unreadable ? "unreadable" : await checks().changeLines(unit.root, unit.base, left) };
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
  await loadChecks();
  const operations = new GateOperations();
  operations.beginRun("request-1");
  const startedAt = new Date().toISOString();
  const checksAtStart = shareableChecks(new Map([["", projects]])) ?? [];
  const requestContext: Receipt["requestContext"] = { requests: [] };
  operations.beginAttempt();
  let closed: AttemptEnd = "stopped";
  try {
    const engine = await engineName();
    const run = { base, startedAt, engine, requestContext, requestReview: { ...noRequestReview, context: [] } };
    const read = await changedUnit(cwd, "", base, undefined, undefined, startedAt, undefined, signal, false);
    stopIf(signal);
    if (read === "unchanged") return undefined;
    if (read === undefined) {
      closed = "settled";
      return { version: 3, repository: false, ...run, settledAt: new Date().toISOString(), ...noEvidence,
        codeEvidence: { ...noEvidence.codeEvidence, checksAtStart } };
    }
    const receipt = await settledUnit(read, run, projects, checksAtStart, operations, signal);
    closed = "settled";
    return receipt;
  } catch (error) {
    if (!signal.aborted) throw error;
    return await stoppedReceipt(cwd, base, startedAt, requestContext, checksAtStart,
      `the operator stopped the run while Tesota verified it; ${cutShort(operations.unfinished())}`);
  } finally { operations.closeAttempt(closed); }
}

/** Every rung for the one changed unit, and its receipt. */
async function settledUnit(unit: ChangedUnit, run: Pick<Receipt, "base" | "startedAt" | "engine" | "requestContext" | "requestReview">,
  projects: readonly ProjectChecks[], checksAtStart: readonly ReceiptCheckPlan[], operations: GateOperations, signal: AbortSignal): Promise<Receipt> {
  const ops = operations.forUnit(unit.folder);
  const files = await contractFiles(unit.root, unit.changed, signal);
  stopIf(signal);
  // What LemmaScript launches for a file: `lsc regen`, then `lsc check` (`proveFile`).
  const spec = (path: string): OperationSpec => ({ method: "proof", unit: unit.folder, target: `lsc regen && lsc check --backend=dafny ${path}` });
  const planned = files.map((path) => ops.plan(spec(path)));
  const proofs: UnitEvidence["proofs"][number][] = [];
  for (const [k, path] of files.entries()) {
    const evidence = await ops.run(spec(path), () => proveFile(unit.root, path, signal), (proved) => proved.outcome, planned[k]);
    stopIf(signal);
    proofs.push({ path, evidence, verdict: gateVerdict(evidence.outcome, `${evidence.outcome}\n${evidence.output}`, []) });
  }
  let deadline: number | undefined;
  const rung = await testRung(unit.root, unit.base, unit.changed, new Map(), signal, ops, undefined, true, comparedWith(unit, true),
    projects, () => deadline ??= performance.now() + 120_000);
  stopIf(signal);
  const sources = await provedSources(unit.root, unit.base, proofs);
  // No model is called: contracts are measured by mutation alone.
  const strength = await checks().contractStrength(sources, signal,
    () => Promise.resolve({ status: "disabled", reason: "contract comparison disabled by the operator" }), ops, unit.folder);
  stopIf(signal);
  const models = await checkedModels(unit, ops, signal);
  const evidence = await operations.run({ method: "receipt", unit: "", target: "receipt" },
    () => unitEvidence(unit, "diff", proofs, rung, { sources, strength }, models, signal), () => "done");
  stopIf(signal);
  const requestReview: Receipt["requestReview"] = { kind: "model_opinion",
    openCases: { status: "disabled", reason: "the operator disabled open cases" }, context: [],
    contractComparison: checks().combineComparisons([strength.contractComparison]) };
  return { version: 3, ...run, ...evidence, settledAt: new Date().toISOString(), requestReview,
    codeEvidence: { ...evidence.codeEvidence, checksAtStart } };
}

/** Each model the change touched, checked with TLC, and the changed model files that declare no header. */
async function checkedModels(unit: ChangedUnit, ops: OperationSink, signal: AbortSignal): Promise<ModelRung> {
  const planned = await checks().plannedModels(unit.root, unit.changed);
  const models: ModelResult[] = [];
  for (const plan of planned.models) {
    if (!checksModel(plan.touched, false)) continue;
    const check: ModelCheck = await checks().checkModel(unit.root, plan.path, unit.changed, signal, ops, undefined, undefined);
    stopIf(signal);
    models.push({ ...check, verdict: gateVerdict(check.evidence.outcome, checks().modelFailure(check), []) });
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
  const inventory = await Promise.race([leftChanged(cwd, "", base, undefined, startedAt, undefined, reading.signal), limit]);
  clearTimeout(timer);
  reading.abort();
  await gitStopped(reading.signal);
  return { version: 3, repository: true, base, startedAt, settledAt: new Date().toISOString(), engine: await engineName(), ...noEvidence,
    ...inventory, codeEvidence: { ...noEvidence.codeEvidence, checksAtStart }, stopped: reason,
    requestContext, requestReview: { ...noRequestReview, context: [] } };
}
