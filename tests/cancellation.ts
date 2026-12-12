import { hookCommand } from "../src/hooks/hook.js";
import { runProcess } from "../src/lib/process.js";

// Run under the CLI's runtime so Windows uses Job Objects. Vitest stays on Node for home isolation.
const [, , action, root, input, limit] = process.argv;
if (!root) throw new Error("Missing fixture directory");
if (action === "stop" && input && limit) {
  process.exitCode = await hookCommand(["claude-code", "stop"], root, {
    out: (text) => { process.stdout.write(text); },
    error: (text) => { process.stderr.write(text); },
  }, async () => input, undefined, Number(limit));
} else if (action === "cancel") {
  const controller = new AbortController();
  process.stdin.once("data", () => { controller.abort(); });
  const result = await runProcess("node", ["run.js"], root, controller.signal, 60_000);
  process.stdin.pause();
  process.stdout.write(result.ended);
} else throw new Error("Invalid cancellation fixture arguments");
