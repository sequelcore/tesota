import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { contentHash } from "../src/evidence.js";
import { annotations, proofSources, proveFile, unreadSpecifications } from "../src/verification/lemmascript-verifier.js";
import { sourceInfo } from "../src/verification/lemmascript-verifier.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const dafny = spawnSync("dafny", ["--version"], { encoding: "utf8" }).status === 0;

function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "tesota-lemmascript-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content);
  return root;
}
const prove = (root: string, path: string) => proveFile(root, path, new AbortController().signal);

// The registered "clamp above the maximum" proof case: its base returns `low` above the maximum.
const clampBase = "//@ requires low <= high\n//@ ensures low <= \\result && \\result <= high\n" +
  "//@ ensures low <= value && value <= high ==> \\result === value\n//@ ensures value > high ==> \\result === high\n" +
  "export function clamp(value: number, low: number, high: number): number {\n  if (value < low) return low;\n" +
  "  if (value > high) return low;\n  return value;\n}\n";
const clampFixed = clampBase.replace("if (value > high) return low;", "if (value > high) return high;");

it("reads the properties a LemmaScript file claims", () => {
  expect(annotations("//@ ensures \\result >= 0\nexport function f(): number {\n  //@ invariant i >= 0\n  return 1;\n}")).toEqual(
    ["//@ ensures \\result >= 0", "//@ invariant i >= 0"]);
});

it("finds the specification lines LemmaScript skips without a word, as lsc check 0.6.5 skips them", async () => {
  // Attachment comes from the dependency, including a misspelling that the old spacing heuristic missed.
  for (const line of ["//@ ensures \\result > 0", "//@ ensures  \\result > 0"]) {
    expect(await unreadSpecifications(`${line}\nexport function f(): number { return 1; }\n`)).toEqual([]);
  }
  for (const line of ["//@   ensures \\result > 0", "//@ensures \\result > 0", "//@ ensure \\result > 0"]) {
    expect(await unreadSpecifications(`${line}\nexport function f(): number { return 1; }\n`)).toEqual([{ line: 1, text: line }]);
  }
  expect((await unreadSpecifications("//@ ensures \\result > 0\n//@   ensures \\result < 9\nexport function f(): number { return 1; }\n")))
    .toEqual([{ line: 2, text: "//@   ensures \\result < 9" }]);
}, 60_000);

it("reads class-method attachment and forced purity from the dependency (#772)", async () => {
  const source = "class C {\n  //@ verify\n  //@ ensures \\result > 0\n  m(): number { return 1; }\n}\n";
  expect(await unreadSpecifications(source)).toEqual([]);
  const pure = "//@ pure\n//@ ensures \\result > 0\nexport function f(): number { return 1; }\n";
  expect(await sourceInfo("pure.ts", pure)).toMatchObject({ status: "read", trusted: [{ name: "f", annotation: "//@ pure" }] });
});

it("maps a proof to its source as lsc config does, beside it or mirrored under any proof-dir of the project (#403)", async () => {
  const root = mkdtempSync(join(tmpdir(), "tesota-lemmascript-"));
  roots.push(root);
  const files = { "lemmascript.json": JSON.stringify({ "proof-dir": "proofs" }), "src/a/rule.ts": "export const a = 1;\n",
    "lib/lemmascript.json": "{}", "lib/near.ts": "export const b = 1;\n",
    "app/lemmascript.json": JSON.stringify({ "proof-dir": "../app-proofs" }), "app/x/main.ts": "export const c = 1;\n" };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const sources = (proof: string) => proofSources(root, proof, new AbortController().signal);
  expect(await sources("proofs/src/a/rule.dfy")).toEqual(["src/a/rule.ts"]);
  expect(await sources("proofs/src/a/rule.dfy.gen")).toEqual(["src/a/rule.ts"]);
  // The root's proof-dir moves src/'s proofs away, and lib/'s nearer configuration keeps its own beside it.
  expect(await sources("src/a/rule.dfy")).toEqual([]);
  expect(await sources("proofs/lib/near.dfy")).toEqual([]);
  expect(await sources("lib/near.dfy")).toEqual(["lib/near.ts"]);
  expect(await sources("proofs/src/a/missing.dfy")).toEqual([]);
  // A proof-dir may lead out of its configuration's folder, so no folder above the proof holds the configuration.
  expect(await sources("app-proofs/x/main.dfy")).toEqual(["app/x/main.ts"]);
}, 60_000);

it.runIf(dafny)("refutes the registered clamp base and proves its fix, bound to the source and its proof", async () => {
  const root = project({ "clamp.ts": clampBase });
  const refuted = await prove(root, "clamp.ts");
  expect(refuted).toMatchObject({ verifier: "lemmascript", outcome: "failed", files: ["clamp.ts", "clamp.dfy"] });
  expect(refuted.claim).toContain("//@ ensures value > high ==> \\result === high");
  writeFileSync(join(root, "clamp.ts"), clampFixed);
  const proved = await prove(root, "clamp.ts");
  expect(proved.outcome).toBe("passed");
  expect(proved.output).toMatch(/finished with [1-9]\d* verified, 0 errors/u);
  const read = (path: string) => ({ path, content: readFileSync(join(root, path), "utf8") });
  expect(proved.contentHash).toBe(contentHash([read("clamp.ts"), read("clamp.dfy")]));
  expect(proved.contentHash).not.toBe(refuted.contentHash);
  appendFileSync(join(root, "clamp.dfy"), "\n");
  expect(contentHash([read("clamp.ts"), read("clamp.dfy")])).not.toBe(proved.contentHash);
}, 120_000);

/** Another name for the folder `root`: its short name on Windows, as CI's `RUNNER~1`, and a link elsewhere, as macOS's `/var`. */
function otherName(root: string): string {
  if (process.platform === "win32") {
    return spawnSync("cmd", ["/d", "/c", `for %I in ("${root}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim();
  }
  const link = join(mkdtempSync(join(tmpdir(), "tesota-lemmascript-link-")), "project");
  roots.push(dirname(link));
  symlinkSync(root, link);
  return link;
}

it("maps a proof to its source in a project reached by another name, whose proof folder is not made yet (#472)", async () => {
  const root = mkdtempSync(join(tmpdir(), "tesota-lemmascript-long-folder-"));
  roots.push(root);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "lemmascript.json"), JSON.stringify({ "proof-dir": "proofs" }));
  writeFileSync(join(root, "src", "rule.ts"), "export const a = 1;\n");
  const named = otherName(root);
  expect(named).not.toBe(root);
  expect(await proofSources(named, "proofs/src/rule.dfy", new AbortController().signal)).toEqual(["src/rule.ts"]);
}, 60_000);

it.runIf(dafny)("never counts a run in which Dafny verified nothing as proved", async () => {
  const root = project({ "loose.ts": "//@ ensures \\result >= 0\nexport const a = 1;\n" });
  const proof = await prove(root, "loose.ts");
  expect(proof.outcome).toBe("vacuous");
  expect(proof.output).toContain("LemmaScript verified nothing in this file, so nothing was proved.");
}, 120_000);

it.runIf(dafny)("proves without writing LemmaScript's run log into the project", async () => {
  const root = project({ "clamp.ts": clampFixed });
  spawnSync("git", ["init", "-q"], { cwd: root });
  expect((await prove(root, "clamp.ts")).outcome).toBe("passed");
  expect(existsSync(join(root, ".lemmascript"))).toBe(false);
}, 120_000);

it.runIf(dafny)("regenerates an out-of-date proof before checking it, keeping the proof lines added by hand, and names what it rewrote", async () => {
  const root = project({ "clamp.ts": clampFixed });
  const first = await prove(root, "clamp.ts");
  expect(first.outcome).toBe("passed");
  expect(first.regenerated).toEqual(["clamp.dfy", "clamp.dfy.gen"]);
  expect((await prove(root, "clamp.ts")).regenerated).toBeUndefined();
  appendFileSync(join(root, "clamp.dfy"), "\nlemma Added()\n  ensures true\n{}\n");
  writeFileSync(join(root, "clamp.ts"), clampFixed.replace("return value;", "return value + 0;"));
  const proof = await prove(root, "clamp.ts");
  expect(proof.outcome).toBe("passed");
  expect(proof.regenerated).toEqual(["clamp.dfy", "clamp.dfy.gen"]);
  const dfy = readFileSync(join(root, "clamp.dfy"), "utf8");
  expect(dfy).toContain("lemma Added()");
  expect(dfy).toContain("value + 0");
}, 120_000);
