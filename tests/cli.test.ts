import { expect, it } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { runCli } from "../src/cli.js";
import { testedProject, useSettleHarness } from "./settle-harness.js";

useSettleHarness();

/** `tesota` with `args` in `cwd`, and what it wrote. */
async function tesota(args: string[], cwd = process.cwd()): Promise<{ code: number; out: string; error: string }> {
  let out = "";
  let error = "";
  const code = await runCli(args, cwd, { out: (text) => { out += text; }, error: (text) => { error += text; } });
  return { code, out, error };
}

it("prints its version", async () => {
  expect(await tesota(["--version"])).toEqual({ code: 0, out: `${manifest.version}\n`, error: "" });
});

it.each([["--help"], ["-h"]])("prints its commands for %s", async (flag) => {
  const { code, out, error } = await tesota([flag]);
  expect([code, error]).toEqual([0, ""]);
  expect(out).toContain("tesota verify --base <rev>");
});

it.each([[[]], [["review"]]])("rejects %j as a usage error, naming the commands", async (args) => {
  const { code, out, error } = await tesota(args);
  expect([code, out]).toEqual([2, ""]);
  expect(error).toContain("tesota verify --base <rev>");
});

it("runs verify", async () => {
  const { code, out, error } = await tesota(["verify", "--base", "HEAD", "--owner", "operator"], testedProject());
  expect([code, out]).toEqual([3, ""]);
  expect(error).toContain("Nothing differs from HEAD");
});
