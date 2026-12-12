import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { clearTestReports, introducedTests, normalizeReportPath, parseJUnitReport, readTestResults,
  type ReportedStatus, type TestResults } from "../src/checks/suites/test-report.js";
import { baseTestStatus, checkOrigin, type CheckOutcome, type ReportedTest, testOrigin,
  type TestStatus } from "../src/checks/suites/check-origin-rule.js";
import { temporaryFolder } from "./temporary-folder.js";

it("distinguishes assertion failures from named setup errors before source credit (#669)", () => {
  const root = temporaryFolder("tesota-assertion-report-");
  writeFileSync(join(root, "results.xml"), '<testsuite tests="2" name="value.test.ts">' +
    '<testcase name="assertion"><failure type="AssertionError"/></testcase>' +
    '<testcase name="setup"><failure type="TypeError"/></testcase></testsuite>');
  const report = readTestResults(root, ["results.xml"]);
  expect(report?.assertionFailures).toEqual(new Set(["value.test.ts > assertion"]));
});

it("keeps Jest assertions in different files distinct and refuses malformed native reports", () => {
  const root = temporaryFolder("tesota-jest-report-");
  // Jest names suites by real path; tmpdir() may be behind a link or a short name.
  const real = realpathSync.native(root);
  const report = { testResults: [
    { name: join(real, "first.test.js"), assertionResults: [{ fullName: "adds", status: "passed" }] },
    { name: join(real, "second.test.js"), assertionResults: [{ fullName: "adds", status: "failed" }] },
  ] };
  writeFileSync(join(root, "results.json"), JSON.stringify(report));
  expect([...readTestResults(root, ["results.json"])?.tests ?? []]).toEqual([
    ["first.test.js > adds", "passed"], ["second.test.js > adds", "failed"],
  ]);
  writeFileSync(join(root, "results.json"), JSON.stringify({ testResults: [{ name: join(real, "first.test.js"), assertionResults: [{ fullName: "adds", status: "unknown" }] }] }));
  expect(readTestResults(root, ["results.json"])).toBeUndefined();
  // A report holding fewer tests than it counts was cut short, so none of it is evidence.
  writeFileSync(join(root, "results.json"), JSON.stringify({ ...report, numTotalTests: 3 }));
  expect(readTestResults(root, ["results.json"])).toBeUndefined();
  writeFileSync(join(root, "results.json"), JSON.stringify({ ...report, numTotalTests: 2 }));
  expect(readTestResults(root, ["results.json"])?.tests.size).toBe(2);
});

it("reads a real Jest report of a checkout behind a link, as macOS and Windows temp folders are", () => {
  const real = temporaryFolder("tesota-jest-real-");
  const link = join(temporaryFolder("tesota-jest-link-"), "checkout");
  symlinkSync(real, link, "junction");
  const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "jest-report.json"), "utf8"));
  fixture.testResults[0].name = join(realpathSync.native(real), "math.test.cjs");
  writeFileSync(join(real, "results.json"), JSON.stringify(fixture));
  expect([...readTestResults(link, ["results.json"])?.tests ?? []]).toEqual([
    ["math.test.cjs > adds", "passed"], ["math.test.cjs > subtracts badly", "failed"], ["math.test.cjs > later", "skipped"],
  ]);
});

it("refuses Jest reports that leave suite/runtime or snapshot failures outside their assertions (#728)", () => {
  const root = temporaryFolder("tesota-jest-errors-");
  const suite = { name: join(realpathSync.native(root), "legacy.test.js"), status: "failed",
    assertionResults: [{ fullName: "legacy", status: "failed" }] };
  for (const report of [
    { numRuntimeErrorTestSuites: 1, testResults: [suite] },
    { testResults: [suite, { name: join(root, "broken.test.js"), testExecError: { message: "Cannot find module" }, assertionResults: [] }] },
    { snapshot: { failure: true }, testResults: [suite] },
  ]) {
    writeFileSync(join(root, "results.json"), JSON.stringify(report));
    expect(readTestResults(root, ["results.json"])).toBeUndefined();
  }
});

const outcomes: readonly CheckOutcome[] = ["passed", "failed", "timed_out", "cancelled", "not_started", "unconfirmed", "changed_files"];
const statuses: readonly TestStatus[] = ["passed", "failed", "skipped", "absent", "unread"];

it("makes a test introduced only when it fails with the changes and passes or has no result without them", () => {
  for (const candidate of statuses) {
    for (const base of statuses) {
      const expected = candidate !== "failed" ? "unknown" : base === "passed" || base === "absent" ? "introduced"
        : base === "failed" ? "preexisting" : "unknown";
      expect(testOrigin(candidate, base), `${candidate} on ${base}`).toBe(expected);
    }
  }
});

it("gives a test no result on the base only when the base wrote a report the candidate named it in", () => {
  for (const reported of ["passed", "failed", "skipped", "none"] as readonly ReportedTest[]) {
    for (const covered of [true, false]) {
      const expected = reported !== "none" ? reported : covered ? "absent" : "unread";
      expect(baseTestStatus(reported, covered), `${reported}, covered ${covered}`).toBe(expected);
    }
  }
});

it("lets tests make a failure introduced, and only reports seen on the base make it already there (#726)", () => {
  for (const candidate of outcomes) {
    for (const base of outcomes) {
      for (const seen of [false, true]) {
        const failing = candidate === "failed" || candidate === "timed_out";
        const byOutcome = !failing ? "unknown" : base === "passed" ? "introduced" : base === candidate && seen ? "preexisting" : "unknown";
        expect(checkOrigin(candidate, base, 0, true, seen), `${candidate} on ${base}, seen ${seen}`).toBe(byOutcome);
        const withTests = failing && (base === "failed" || base === "timed_out") ? "introduced" : byOutcome;
        expect(checkOrigin(candidate, base, 2, true, seen), `${candidate} on ${base} with tests, seen ${seen}`).toBe(withTests);
      }
    }
  }
});

it("never names the cause of a failure when the two runs differed in their conditions (#267)", () => {
  for (const candidate of outcomes) {
    for (const base of outcomes) {
      expect(checkOrigin(candidate, base, 0, false, true), `${candidate} on ${base}`).toBe("unknown");
      expect(checkOrigin(candidate, base, 2, false, true), `${candidate} on ${base} with tests`).toBe("unknown");
    }
  }
});

const vitest = `<?xml version="1.0" encoding="UTF-8" ?>
<!-- written by a test runner -->
<testsuites name="vitest tests" tests="5" failures="2" errors="0" time="1.2">
  <testsuite name="tests/price.test.ts" timestamp="2026-09-28T00:00:00Z" hostname="h" tests="5" failures="2" errors="0" skipped="1" time="1">
    <testcase classname="tests/price.test.ts" name="discounts &quot;over&quot; $100" time="0.1">
    </testcase>
    <testcase classname="tests/price.test.ts" name="rounds &lt;cents&gt;" time="0.1">
      <failure message="expected 1 &amp; 2 to be &#x3C;3" type="AssertionError"><![CDATA[at price.test.ts:3 <tag> ]]>
AssertionError: expected 1 &amp; 2
      </failure>
    </testcase>
    <testcase classname="tests/price.test.ts" name="listens on loopback" time="0">
      <error message="EACCES"/>
    </testcase>
    <testcase classname="tests/price.test.ts" name="later" time="0"><skipped/></testcase>
    <testcase name="no class" time="0"/>
  </testsuite>
</testsuites>
`;

it("reads a runner's JUnit report: failures, errors, skips, escapes and character data", () => {
  expect(parseJUnitReport(vitest)).toEqual(new Map<string, ReportedStatus>([
    ["tests/price.test.ts > discounts \"over\" $100", "passed"],
    ["tests/price.test.ts > rounds <cents>", "failed"],
    ["tests/price.test.ts > listens on loopback", "failed"],
    ["tests/price.test.ts > later", "skipped"],
    ["tests/price.test.ts > no class", "passed"],
  ]));
  expect(parseJUnitReport('<testsuite name="s"></testsuite>')).toEqual(new Map());
});

it.each([
  ["empty", ""],
  ["not a report", "<html><body/></html>"],
  ["unclosed", '<testsuites><testsuite name="s"><testcase name="a"></testsuite></testsuites>'],
  ["unterminated character data", '<testsuite><testcase name="a"><failure><![CDATA[x</failure></testcase></testsuite>'],
  ["a second root", '<testsuite name="a"/><testsuite name="b"/>'],
  ["a test without a name", '<testsuite><testcase classname="c"/></testsuite>'],
  ["a test inside a test", '<testsuite><testcase name="a"><testcase name="b"/></testcase></testsuite>'],
  ["an unknown entity", '<testsuite><testcase name="a &nbsp; b"/></testsuite>'],
  ["a document type", '<!DOCTYPE x [<!ENTITY e "y">]><testsuite><testcase name="&e;"/></testsuite>'],
  ["a truncated file", '<testsuites><testsuite name="s"><testcase name="a"/>'],
])("reads nothing from a report that is not whole: %s", (_label, xml) => {
  expect(parseJUnitReport(xml)).toBeUndefined();
});

// Bun 1.4's JUnit report, as written on Windows: the file only in `file`, the describe block as the class.
const bun = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="3" assertions="2" failures="1" skipped="1" time="0.02">
  <testsuite name="tests\\x.test.ts" file="tests\\x.test.ts" tests="3" assertions="2" failures="1" skipped="1" time="0.001" hostname="">
    <testsuite name="grp" file="tests\\x.test.ts" line="2" tests="2" assertions="1" failures="0" skipped="1" time="0" hostname="">
      <testcase name="a" classname="grp" time="0.000021" file="tests\\x.test.ts" line="2" assertions="1" />
      <testcase name="s" classname="grp" time="0" file="tests\\x.test.ts" line="2" assertions="0"><skipped /></testcase>
    </testsuite>
    <testcase name="b" classname="" time="0.0001" file="tests\\x.test.ts" line="3" assertions="1"><failure type="AssertionError"/></testcase>
  </testsuite>
</testsuites>
`;

it("names Bun's tests by their file, as the other runners' are (#615)", () => {
  expect(parseJUnitReport(bun)).toEqual(new Map<string, ReportedStatus>([
    ["tests/x.test.ts > grp > a", "passed"], ["tests/x.test.ts > grp > s", "skipped"], ["tests/x.test.ts > b", "failed"],
  ]));
});

it("reads nothing from a report holding fewer or more tests than its root counts (#615)", () => {
  expect(parseJUnitReport(bun.replace('tests="3" assertions="2" failures="1" skipped="1" time="0.02"', 'tests="4"'))).toBeUndefined();
  expect(parseJUnitReport(bun.replace('tests="3" assertions="2" failures="1" skipped="1" time="0.02"', 'tests="2"'))).toBeUndefined();
  expect(parseJUnitReport(bun.replace('tests="3" assertions="2" failures="1" skipped="1" time="0.02"', 'tests="many"'))).toBeUndefined();
  expect(parseJUnitReport('<testsuites name="vitest tests" tests="0"></testsuites>')).toEqual(new Map());
});

it("counts a test named twice as failed when either run failed, and as passed only when both passed", () => {
  expect(parseJUnitReport(`<testsuite name="s"><testcase name="a"/><testcase name="a"><failure/></testcase>
    <testcase name="b"><skipped/></testcase><testcase name="b"/></testsuite>`))
    .toEqual(new Map([["s > a", "failed"], ["s > b", "skipped"]]));
});

it.each([
  ["test-reports/unit.xml", "test-reports/unit.xml"],
  [" test-reports\\workspace.xml ", "test-reports/workspace.xml"],
  ["../unit.xml", undefined], ["reports/../../unit.xml", undefined], ["/tmp/unit.xml", undefined],
  ["C:\\reports\\unit.xml", undefined], ["\\\\server\\unit.xml", undefined], [".git/unit.xml", undefined],
  ["reports//unit.xml", undefined], ["./unit.xml", undefined], ["", undefined],
])("keeps report paths inside the repository and outside .git: %j", (path, expected) => {
  expect(normalizeReportPath(path)).toBe(expected);
});

function checkout(files: Record<string, string>): string {
  const root = temporaryFolder("tesota-test-report-");
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const report = (cases: Record<string, "passed" | "failed">): string => `<testsuite name="s">${Object.entries(cases)
  .map(([name, status]) => `<testcase name="${name}">${status === "failed" ? "<failure/>" : ""}</testcase>`).join("")}</testsuite>`;

it("credits only reports without stray character data outside the root", () => {
  const xml = report({ a: "passed" });
  const root = checkout({
    "valid.xml": "\uFEFF<?xml version=\"1.0\"?>\r\n<!-- before -->" + xml + "\t<?done?>\n",
    "prefix.xml": "log" + xml,
    "suffix.xml": xml + "log",
    "cdata.xml": xml + "<![CDATA[log]]>",
    "space.xml": xml + "\u00a0",
  });
  const invalid = ["prefix.xml", "suffix.xml", "cdata.xml", "space.xml"];
  expect(readTestResults(root, invalid)).toBeUndefined();
  expect(readTestResults(root, [...invalid, "valid.xml"])?.read).toEqual(new Set(["valid.xml"]));
});

it("merges a check's reports, and records where each test came from and which reports were read", () => {
  const root = checkout({ "r/unit.xml": report({ a: "failed" }), "r/workspace.xml": report({ b: "passed", a: "passed" }),
    "r/broken.xml": "<testsuite" });
  expect(readTestResults(root, ["r/unit.xml", "r/workspace.xml"])).toEqual({
    tests: new Map([["s > a", "failed"], ["s > b", "passed"]]),
    sources: new Map([["s > a", ["r/unit.xml", "r/workspace.xml"]], ["s > b", ["r/workspace.xml"]]]),
    read: new Set(["r/unit.xml", "r/workspace.xml"]), assertionFailures: new Set() });
  expect(readTestResults(root, ["r/unit.xml", "r/missing.xml", "r/broken.xml"])).toEqual({
    tests: new Map([["s > a", "failed"]]), sources: new Map([["s > a", ["r/unit.xml"]]]), read: new Set(["r/unit.xml"]), assertionFailures: new Set() });
  expect(readTestResults(root, ["r/missing.xml"])).toBeUndefined();
  expect(clearTestReports(root, ["r/unit.xml", "r/missing.xml"])).toEqual([]);
  expect(readTestResults(root, ["r/unit.xml"])).toBeUndefined();
});

it("reports what it cannot remove, and neither removes nor reads through a link out of the checkout", () => {
  const outside = checkout({ "unit.xml": report({ a: "failed" }) });
  const root = checkout({ "r/folder.xml/inside.txt": "x" });
  symlinkSync(outside, join(root, "linked"), "junction");
  expect(clearTestReports(root, ["r/folder.xml", "linked/unit.xml", "r/missing.xml"])).toEqual(["r/folder.xml", "linked/unit.xml"]);
  expect(existsSync(join(outside, "unit.xml"))).toBe(true);
  expect(existsSync(join(root, "r/folder.xml/inside.txt"))).toBe(true);
  expect(readTestResults(root, ["linked/unit.xml", "r/folder.xml"])).toBeUndefined();
});

it("names the tests that fail only with the changes, judging a test with no base result by its own report", () => {
  const results = (tests: Record<string, ReportedStatus>, read: string[], source = (_name: string) => read): TestResults =>
    ({ tests: new Map(Object.entries(tests)), read: new Set(read),
      sources: new Map(Object.keys(tests).map((name) => [name, source(name)])) });
  const candidate = results({ loopback: "failed", price: "failed", added: "failed", flaky: "failed", fixed: "passed",
    later: "failed" }, ["unit.xml", "workspace.xml"], (name) => [name === "later" ? "workspace.xml" : "unit.xml"]);
  const base = results({ loopback: "failed", price: "passed", flaky: "skipped", fixed: "failed" }, ["unit.xml", "workspace.xml"]);
  expect(introducedTests(candidate, base)).toEqual(["added", "later", "price"]);
  // The base run did not write the report `later` is in, so its absence there says nothing; `added`'s report was read.
  expect(introducedTests(candidate, { ...base, read: new Set(["unit.xml"]) })).toEqual(["added", "price"]);
  expect(introducedTests(candidate, undefined)).toEqual([]);
  expect(introducedTests(undefined, base)).toEqual([]);
});
