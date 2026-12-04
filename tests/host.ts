import { checkShell } from "../src/check-shell.js";
import { provideHost } from "../src/host.js";

/**
 * The engine's parts as these tests run Tesota's verification without the
 * engine, which runs on Bun: its version, its key for expanding
 * output, the shell the project's checks run in, and work without a
 * competing writer.
 */
provideHost({
  version: "0.1.0",
  // The engine's gate tests exercise the real settings reader on Bun.
  verificationModels: () => ({}),
  checksTrusted: () => false,
  keyText: (action) => action === "app.tools.expand" ? "ctrl+o" : action,
  // These tests exercise verification in one writer; the engine's snapshot tests exercise its OS lock on Bun.
  withLockWhile: (_path, work) => work(),
  shellConfig: checkShell,
});
