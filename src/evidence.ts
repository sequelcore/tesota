import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProofOutcome } from "./verification/proof-outcome-rule.js";

/** Dependency-owned clauses and selection, with source text from extract and semantic facts from info --typed. */
export type ProofInfo = { readonly status: "unavailable"; readonly reason: string } | {
  readonly status: "read";
  readonly functions: readonly { readonly name: string; readonly clauses: readonly string[]; readonly bodyClauses: readonly string[] }[];
  readonly trusted: readonly { readonly name: string; readonly annotation: string }[];
  readonly semanticGap?: string;
};

/**
 * What one verifier run checked, how it ended and what it printed, bound to
 * the content it checked: evidence describes the files only while their
 * content still has `contentHash`.
 */
export interface Evidence {
  /** `command` for a project command, such as its tests, run on the changed files; `tlc` for a model's check (`checkModel`). */
  readonly verifier: "lemmascript" | "command" | "tlc";
  /** What a pass establishes, in words a reviewer can confirm. */
  readonly claim: string;
  /** What a pass does not establish. */
  readonly limits: string;
  readonly outcome: ProofOutcome;
  /** Settlement found different content; the run's evidence cannot establish the current content. */
  readonly invalidated?: "content_changed";
  /** The end of what the verifier printed, or why it did not run. */
  readonly output: string;
  readonly durationMs: number;
  /** The files the run checked, relative to the project root, in the order `contentHash` covers them. */
  readonly files: readonly string[];
  readonly contentHash: string;
  /** What LemmaScript actually selected and attached, tied to the same checked source hash. */
  readonly proofInfo?: ProofInfo;
  readonly unreadSpecifications?: readonly { readonly line: number; readonly text: string }[];
  /** The proof files this run wrote or rewrote in the project (`lsc regen`), relative to its root; absent when it left them as they were. */
  readonly regenerated?: readonly string[];
}

/** Why evidence invalidated at settlement cannot establish the current content. */
export const staleEvidenceWords = "Evidence is stale: checked content changed before the receipt settled; current content was not checked.";

function passedWords(evidence: Evidence): string {
  const info = evidence.proofInfo;
  if (info?.status === "unavailable" || info?.status === "read" && info.semanticGap !== undefined) return "the proof passed, but its scope could not be fully read";
  if ((evidence.unreadSpecifications?.length ?? 0) > 0) return "some //@ specifications were not attached";
  return info?.status === "read" && info.trusted.length > 0 ? "contracts hold within the recorded abstraction limits" : "every contract holds";
}

/**
 * A proof's run in a few words for people: how it ended, Dafny's first error
 * and the contract line it points at, and Dafny's tally. Dafny prints CRLF
 * on Windows.
 */
export function proofSummary(evidence: Evidence): { readonly words: string; readonly at?: string; readonly tally?: string } {
  if (evidence.invalidated === "content_changed") return { words: staleEvidenceWords };
  const tally = /finished with (\d+ verified, \d+ errors?)/u.exec(evidence.output)?.[1];
  const counted = tally === undefined ? {} : { tally };
  if (evidence.outcome === "passed") {
    return { words: passedWords(evidence), ...counted };
  }
  if (evidence.outcome === "vacuous") return { words: "Dafny verified nothing, so no contract was proved", ...counted };
  if (evidence.outcome === "timed_out") return { words: "the proof ran past its time limit" };
  if (evidence.outcome === "cancelled") return { words: "the proof was stopped" };
  if (evidence.outcome === "not_started") return { words: `the proof could not run: ${evidence.output.trim().split(/\r?\n/u).at(-1) ?? ""}` };
  const error = /Error: ([^\r\n]+)/u.exec(evidence.output)?.[1]?.trim();
  const at = /Related location[^\r\n]*\r?\n[^\r\n]*\r?\n\s*\d+\s*\|\s*([^\r\n]+)/u.exec(evidence.output)?.[1]?.trim();
  return { words: error ?? "an obligation fails", ...at === undefined ? {} : { at }, ...counted };
}

/** Whether the current files still hold the content a verifier checked, independent of Git's index or HEAD. */
export async function currentContent(root: string, evidence: Pick<Evidence, "files" | "contentHash">): Promise<boolean> {
  const files = await Promise.all(evidence.files.map(async (path) => ({ path,
    content: await readFile(join(root, path), "utf8").catch(() => undefined) })));
  return contentHash(files) === evidence.contentHash;
}

/** The SHA-256 of files' paths and content, in order; an unreadable file counts as absent. */
export function contentHash(files: readonly { readonly path: string; readonly content: string | undefined }[]): string {
  return createHash("sha256").update(JSON.stringify(files.map((file) => [file.path, file.content ?? null]))).digest("hex");
}
