import type { ChangedFile, DiffLine, RemovedLine } from "./diff-lines.js";
import { grammarCommentLines, hasGrammar } from "./grammar-source.js";
import { commentOnlyLines, isScriptPath } from "./typescript-source.js";

/**
 * A changed file, with its content as changed and at the base where the
 * rules need them (`needsContent`): to tell whether an added `requires`
 * annotates a new function, which lemmas a proof leaves without a body, and
 * which check scripts a package manifest selected. A file a grammar reads
 * also has the comment-only lines of each side (`withGrammarComments`).
 * A `.dfy` that LemmaScript generated also has the program it generated last
 * (`generated`, its `.dfy.gen`), so only the lines added by hand count as the
 * change's: the rest come from the source's annotations, which count there,
 * or from LemmaScript's own models of JavaScript, such as `split`.
 */
export interface FileChange extends ChangedFile {
  readonly content?: string | undefined;
  readonly baseContent?: string | undefined;
  readonly generated?: string | undefined;
  readonly comments?: { readonly now: ReadonlySet<number>; readonly before: ReadonlySet<number> };
}

const testPaths = [
  /(^|\/)(__tests__|tests?|specs?)\//u,
  /\.(test|spec)\.[cm]?[jt]sx?$/u,
  /(^|\/)test_[^/]+\.py$/u,
  /_test\.(go|py)$/u,
  /\.snap$/u,
];

/** Whether a path holds tests, or a snapshot they compare against, by the conventions of the common test runners. */
export function isTestPath(path: string): boolean {
  return testPaths.some((pattern) => pattern.test(path));
}

/** Programming languages' file extensions; documentation, configuration, data, SQL and assets are not among them. */
const sourceExtensions: ReadonlySet<string> = new Set(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte",
  "py", "go", "rs", "java", "kt", "kts", "scala", "cs", "fs", "rb", "php", "swift", "m", "mm", "c", "h", "cc", "cpp", "cxx",
  "hpp", "hh", "dart", "lua", "ex", "exs", "erl", "clj", "hs", "ml", "elm", "zig", "nim", "sh", "bash", "ps1"]);

/** A tool's configuration written in a programming language: `vite.config.ts`, `.eslintrc.js`, `babel.config.cjs`. */
const configPath = /(^|\/)([^/]+\.config|\.[^/]+rc)\.[^./]+$/u;

/**
 * Whether a path holds source code in a programming language, by its
 * extension, other than a tool's configuration written in one
 * (`changeCategory`).
 */
export function isSourcePath(path: string): boolean {
  const extension = /\.([^./]+)$/u.exec(path)?.[1]?.toLowerCase();
  return extension !== undefined && sourceExtensions.has(extension) && !configPath.test(path);
}

/**
 * `file` with the comment-only lines of each side its grammar reads
 * (`grammarCommentLines`, `comments`), when a grammar reads it; a side whose
 * content was not read holds none.
 */
export async function withGrammarComments(file: FileChange): Promise<FileChange> {
  if (!hasGrammar(file.path)) return file;
  const read = (content: string | undefined): Promise<Set<number>> =>
    content === undefined ? Promise.resolve(new Set()) : grammarCommentLines(file.path, content);
  return { ...file, comments: { now: await read(file.content), before: await read(file.baseContent) } };
}

/**
 * Which of a changed file's lines hold only a comment, read from the parsed
 * file on each side, since a line alone shows neither a block comment nor a
 * string around it: JavaScript and TypeScript by their parser
 * (`commentOnlyLines`), where a `//@` line is an annotation, and other
 * languages by their grammar (`comments`). A side whose content was not read,
 * or in a language no grammar reads, holds no comment-only line.
 */
export function commentLines(file: FileChange): { added: (line: DiffLine) => boolean; removed: (line: RemovedLine) => boolean } {
  const now = isScriptPath(file.path) ? commentOnlyLines(file.path, file.content ?? "") : file.comments?.now ?? new Set();
  const before = isScriptPath(file.path) ? commentOnlyLines(file.path, file.baseContent ?? "") : file.comments?.before ?? new Set();
  return { added: ({ number }) => now.has(number), removed: ({ base }) => before.has(base) };
}
