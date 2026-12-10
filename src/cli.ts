#!/usr/bin/env bun
import manifest from "../package.json" with { type: "json" };
import { hookCommand, hookUsage } from "./hooks/hook.js";
import { type Output, verifyCommand, verifyUsage } from "./verify/verify.js";

/** The `tesota` command: `verify`, the agents' `hook`, its version and its help. */

const usage = `${verifyUsage}${hookUsage.replace("Usage: ", "       ")}       tesota --version
       tesota --help

Run tesota verify --help or tesota hook --help for options and exit codes.
Docs: https://github.com/sequelcore/tesota/tree/main/docs
`;

/**
 * `tesota` with `args` in `cwd`: writes what it says and returns the exit
 * code; `signal` stops verification, and `input` reads stdin for a hook.
 */
export async function runCli(args: readonly string[], cwd: string, write: Output, signal?: AbortSignal,
  input: () => Promise<string> = async () => ""): Promise<number> {
  const [command, ...rest] = args;
  if (command === "--version") {
    write.out(`${manifest.version}\n`);
    return 0;
  }
  if (command === "--help" || command === "-h") {
    write.out(usage);
    return 0;
  }
  if (command === "verify") return verifyCommand(rest, cwd, write, signal);
  if (command === "hook") return hookCommand(rest, cwd, write, input, signal);
  write.error(`${command === undefined ? "No command given." : `Unknown command ${command}.`}\n${usage}`);
  return 2;
}

/**
 * A binary embeds LemmaScript and tla-ts rather than finding them on disk, so
 * the verifier runs each as `tesota __lsc` or `tesota __tla-ts`
 * (`lemmascript-verifier.ts`, `model-check.ts`). Each reads its arguments
 * from `process.argv` as it loads and sets the exit code itself.
 */
async function embeddedTool(name: "__lsc" | "__tla-ts", args: readonly string[]): Promise<void> {
  process.argv = [process.argv[0] ?? "", name === "__lsc" ? "lsc" : "tla-ts", ...args];
  if (name === "__lsc") {
    // @ts-expect-error -- LemmaScript ships its command without types; it is loaded only to run.
    await import("lemmascript/tools/dist/lsc.js");
    return;
  }
  // @ts-expect-error -- tla-ts ships its command runner without types; Tesota's patch exports it only to run.
  const { runCli: runTlaTs } = await import("tla-ts/run") as { runCli: () => Promise<void> };
  await runTlaTs();
}

/** Everything on stdin, as text: a hook's input. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "__lsc" || command === "__tla-ts") {
    embeddedTool(command, rest).catch((error: unknown) => {
      console.error(error);
      process.exitCode = command === "__lsc" ? 1 : 255;
    });
  } else {
    // An interrupt stops verification and the processes it started; the receipt then says it stopped.
    const stop = new AbortController();
    process.once("SIGINT", () => { stop.abort(); });
    runCli(process.argv.slice(2), process.cwd(), { out: (text) => { process.stdout.write(text); }, error: (text) => { process.stderr.write(text); } },
      stop.signal, readStdin).then((code) => { process.exitCode = code; }, (error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  }
}
