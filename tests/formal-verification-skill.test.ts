import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

const skill = join(process.cwd(), "plugin", "skills", "formal-verification");
const files = ["SKILL.md", ...readdirSync(join(skill, "references")).map((name) => join("references", name))];

it("ships the formal-verification skill in the plugin, named for its folder", () => {
  // A Windows checkout may turn the line ends into CRLF.
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(readFileSync(join(skill, "SKILL.md"), "utf8"))?.[1] ?? "";
  expect(/^name: (.+?)\r?$/mu.exec(header)?.[1]).toBe("formal-verification");
  expect(header).toMatch(/^description: "[^"]+"\r?$/mu);
});

it("links only to files the skill ships", () => {
  const broken = files.flatMap((file) => [...readFileSync(join(skill, file), "utf8").matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/gu)]
    .map(([, target = ""]) => target)
    .filter((target) => !/^[a-z][a-z0-9+.-]*:/iu.test(target) && !existsSync(join(skill, dirname(file), target)))
    .map((target) => `${file} -> ${target}`));
  expect(broken).toEqual([]);
});

it("describes the LemmaScript that Tesota pins, so an upgrade rechecks the reference", () => {
  const { dependencies } = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { dependencies: Record<string, string> };
  const reference = readFileSync(join(skill, "references", "lemmascript.md"), "utf8");
  expect(/Verified against LemmaScript (\S+?)[ ,]/u.exec(reference)?.[1]).toBe(dependencies["lemmascript"]);
});
