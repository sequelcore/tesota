import { availableParallelism } from "node:os";
import { configDefaults, defineConfig } from "vitest/config";
import { lanes } from "./tests/lanes.js";

const files = (names: readonly string[]) => names.map((name) => `tests/${name}`);

export default defineConfig({
  test: {
    setupFiles: ["tests/isolated-home.ts"],
    // Many tests run Git and child processes; in the parallel suite on Windows one that takes 1.4 s alone took over 5 s.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Vitest's default, one worker per core but one, capped at four. Each worker's tests start Git, Bun, TLC and Dafny,
    // which verifies on half the cores by default, so more workers oversubscribe the machine: with a second suite running
    // beside this one, tests outrun their time limits and a timed-out test's cleanup races the processes it left running.
    maxWorkers: Math.min(4, Math.max(1, availableParallelism() - 1)),
    // A nested checkout has its own suite; this checkout's scripts own these tests and their groups.
    projects: [
      { extends: true, test: { name: "pure", include: files(lanes.pure), setupFiles: ["tests/no-processes.ts"] } },
      { extends: true, test: { name: "formal", include: files(lanes.formal) } },
      { extends: true, test: { name: "processes", include: ["tests/**/*.test.ts"],
        exclude: [...configDefaults.exclude, ...files(lanes.pure), ...files(lanes.formal)] } },
    ],
  },
});
