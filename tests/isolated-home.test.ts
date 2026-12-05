import { homedir, tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { expect, it } from "vitest";

it("runs every test in a home folder of its own, never the user's own", () => {
  const user: unknown = JSON.parse(process.env["TESOTA_TEST_USER_HOME"] ?? "{}");
  expect(dirname(homedir())).toBe(resolve(tmpdir()));
  expect(homedir()).not.toBe(typeof user === "object" && user !== null ? Reflect.get(user, "USERPROFILE") : undefined);
  expect(homedir()).not.toBe(typeof user === "object" && user !== null ? Reflect.get(user, "HOME") : undefined);
});
