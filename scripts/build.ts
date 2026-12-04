import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * The `tesota` binary a release ships: `bun build --compile` of the command,
 * which embeds LemmaScript and tla-ts as code (`cli.ts` runs them as
 * `tesota __lsc` and `tesota __tla-ts`), and at the binary's root the files
 * verification reads beside its code: tree-sitter's runtime and each grammar
 * in `grammars/` (`grammar-source.ts`, `binary.ts`). Run as a script, it
 * builds one binary per target into the folder it is given.
 */

const repository = join(import.meta.dir, "..");
const entry = join(repository, "src", "cli.ts");

/** What a binary embeds beside its code, each at the binary's root under its own name. */
function embedded(): string[] {
  const grammars = join(repository, "grammars");
  return [join(repository, "node_modules", "web-tree-sitter", "web-tree-sitter.wasm"),
    ...readdirSync(grammars).filter((name) => name.endsWith(".wasm")).map((name) => join(grammars, name))];
}

/**
 * The systems a release builds for: Linux with glibc and with musl, macOS
 * and Windows, each on x64 and arm64, and the x64 builds again without AVX2
 * ("baseline") for older processors.
 */
const targets = [
  "bun-linux-x64", "bun-linux-x64-baseline", "bun-linux-arm64",
  "bun-linux-x64-musl", "bun-linux-x64-musl-baseline", "bun-linux-arm64-musl",
  "bun-darwin-arm64", "bun-darwin-x64", "bun-darwin-x64-baseline",
  "bun-windows-x64", "bun-windows-x64-baseline", "bun-windows-arm64",
] as const;

/** Compiles the command into `outfile` for `target`. */
function build(outfile: string, target: string): void {
  const build = Bun.spawnSync(["bun", "build", "--compile", "--minify", "--format=esm", `--target=${target}`,
    "--asset-naming=[name].[ext]", entry, ...embedded(), "--outfile", outfile], { cwd: repository, stdout: "ignore", stderr: "pipe" });
  if (build.exitCode !== 0) throw new Error(`bun build --compile failed:\n${build.stderr.toString()}`);
}

const [folder, ...only] = process.argv.slice(2);
if (folder === undefined) throw new Error("Usage: bun scripts/build.ts <folder> [target...]");
mkdirSync(folder, { recursive: true });
for (const target of only.length === 0 ? targets : only) {
  build(join(folder, `tesota-${target.replace(/^bun-/u, "")}${target.includes("windows") ? ".exe" : ""}`), target);
  console.log(`Built ${target}`);
}
