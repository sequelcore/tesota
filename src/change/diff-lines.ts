/**
 * The lines a unified diff, as Git writes it with any amount of context,
 * adds and removes in each file.
 */

export type ChangeStatus = "added" | "modified" | "deleted";

/**
 * A line the change added or removed, with its number in the file as
 * changed: for a removed line, the number of the line that now follows it.
 */
export interface DiffLine {
  readonly number: number;
  readonly text: string;
}

/** A line the change removed, also with its number in the file before the change. */
export interface RemovedLine extends DiffLine {
  readonly base: number;
}

/** Where the base holds a file the change moved, and whether the move left its content as it was. */
export interface Move {
  readonly from: string;
  readonly unchanged: boolean;
}

/** Each file the change moved (`Move`), by its path now. */
export type Moves = ReadonlyMap<string, Move>;

/** What a change did to one file, as its diff shows it. */
export interface ChangedFile {
  readonly path: string;
  readonly status: ChangeStatus;
  /** Present when the change moved the file here from another path. */
  readonly moved?: Move;
  /** The lines the change added, without the diff's marker. */
  readonly added: readonly DiffLine[];
  /** The lines the change removed, without the diff's marker. */
  readonly removed: readonly RemovedLine[];
}

const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u;

/**
 * Walk one diff's lines, reporting each hunk line with the line it shows in
 * the file as changed: its own number for an added or unchanged line, and for
 * a removed line the number the next line will have; and with the line it
 * shows in the file before the change, likewise.
 */
function walk(lines: readonly string[], visit: (line: string, next: number, before: number) => void): void {
  let next = 0;
  let before = 0;
  let hunks = 0;
  for (const line of lines) {
    const header = hunkHeader.exec(line);
    if (header !== null) { before = Number(header[1]); next = Number(header[2]); hunks += 1; continue; }
    // Before the first hunk come the file's headers; `\` marks a missing newline at the end of a file.
    if (hunks === 0 || line.startsWith("\\")) continue;
    visit(line, next, before);
    if (!line.startsWith("-")) next += 1;
    if (!line.startsWith("+")) before += 1;
  }
}

/**
 * One file's change from its section of the diff, `lines`, which is undefined
 * when the diff has none for it. A moved file is unchanged when its section
 * shows neither a hunk nor a binary difference.
 */
function readFile(path: string, status: ChangeStatus, from: string | undefined, lines: readonly string[] | undefined): ChangedFile {
  const added: DiffLine[] = [];
  const removed: RemovedLine[] = [];
  walk(lines ?? [], (line, next, before) => {
    if (line.startsWith("+")) added.push({ number: next, text: line.slice(1) });
    else if (line.startsWith("-")) removed.push({ number: next, base: before, text: line.slice(1) });
  });
  if (from === undefined) return { path, status, added, removed };
  const unchanged = lines !== undefined && !lines.some((line) => hunkHeader.test(line) || line.startsWith("Binary files "));
  return { path, status, moved: { from, unchanged }, added, removed };
}

function sections(diff: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of diff.split(/\r?\n/u)) {
    if (line.startsWith("diff --git ")) { current = []; found.set(line, current); continue; }
    current?.push(line);
  }
  return found;
}

/**
 * Each change's lines, read from `diff`, written with Git's `a/` and `b/`
 * prefixes; a file moved from `from` is read from its section as a rename. A
 * file whose section cannot be found or shows no lines, such as a binary file
 * or a path Git quoted, has none, and a moved one whose section cannot be
 * found counts as changed.
 */
export function changedLines(diff: string, changes: readonly (Pick<ChangedFile, "path" | "status"> & { readonly from?: string })[]): ChangedFile[] {
  const bySection = sections(diff);
  return changes.map(({ path, status, from }) =>
    readFile(path, status, from, bySection.get(`diff --git a/${from ?? path} b/${path}`)));
}
