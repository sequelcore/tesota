#!/usr/bin/env bun
import manifest from "../package.json" with { type: "json" };
import { checkShell } from "./check-shell.js";
import { provideHost } from "./host.js";
import { type Output, verifyCommand, verifyUsage } from "./verify.js";

/** The `tesota` command: `verify`, its version and its help. */

const usage = `${verifyUsage}       tesota --version
       tesota --help

Run tesota verify --help for its options and exit codes.
Docs: https://github.com/sequelcore/tesota/tree/main/docs
`;

/** `tesota` with `args` in `cwd`: writes what it says and returns the exit code; `signal` stops verification. */
export async function runCli(args: readonly string[], cwd: string, write: Output, signal?: AbortSignal): Promise<number> {
  const [command, ...rest] = args;
  if (command === "--version") {
    write.out(`${manifest.version}\n`);
    return 0;
  }
  if (command === "--help" || command === "-h") {
    write.out(usage);
    return 0;
  }
  if (command === "verify") {
    provideHost({ version: manifest.version, keyText: (action) => action, verificationModels: () => ({}), checksTrusted: () => false,
      // `tesota verify` settles against a commit and never snapshots a folder, the one step that takes this lock.
      withLockWhile: (_path, work) => work(), shellConfig: checkShell });
    return verifyCommand(rest, cwd, write, signal);
  }
  write.error(`${command === undefined ? "No command given." : `Unknown command ${command}.`}\n${usage}`);
  return 2;
}

if (import.meta.main) {
  // An interrupt stops verification and the processes it started; the receipt then says it stopped.
  const stop = new AbortController();
  process.once("SIGINT", () => { stop.abort(); });
  runCli(process.argv.slice(2), process.cwd(), { out: (text) => { process.stdout.write(text); }, error: (text) => { process.stderr.write(text); } },
    stop.signal).then((code) => { process.exitCode = code; }, (error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
