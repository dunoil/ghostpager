import { describe, expect, it } from "vitest";
import {
  checkKiroDir,
  checkSpecFiles,
  checkTaskTicks,
  findDashes,
  findSecrets,
  isTextFile,
  parseTasks,
  SPEC_FILES,
  STEERING_FILES,
} from "../../scripts/rules-check.ts";

describe("findDashes", () => {
  it("flags em and en dashes with line numbers", () => {
    const text = `ok\na ${"\u2014"} b\nc ${"\u2013"} d`;
    const f = findDashes("x.md", text);
    expect(f.map((x) => [x.line, x.detail])).toEqual([[2, "em dash"], [3, "en dash"]]);
  });

  it("passes plain hyphens", () => {
    expect(findDashes("x.md", "a - b -- c")).toEqual([]);
  });
});

describe("findSecrets", () => {
  it("flags key-like strings", () => {
    const fake = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
    expect(findSecrets("x.ts", `const k = "${fake}";`)).toHaveLength(1);
    const pem = ["-----BEGIN RSA PRIV", "ATE KEY-----"].join("");
    expect(findSecrets("x.ts", pem)).toHaveLength(1);
    const assigned = `apiKey = "${"a1B2".repeat(6)}"`;
    expect(findSecrets("x.ts", assigned)).toHaveLength(1);
  });

  it("passes ordinary code", () => {
    expect(findSecrets("x.ts", 'const token = "abc"; // short\nconst PORT = 3000;')).toEqual([]);
  });
});

describe("checkKiroDir", () => {
  const ok = { kiroPresent: true, trackedFiles: [".kiro/specs/a.md"], gitignore: "node_modules/\n" };

  it("accepts a tracked, unignored .kiro", () => {
    expect(checkKiroDir(ok)).toEqual([]);
  });

  it("flags missing, untracked and ignored", () => {
    expect(checkKiroDir({ ...ok, kiroPresent: false })).toHaveLength(1);
    expect(checkKiroDir({ ...ok, trackedFiles: ["a.ts"] })).toHaveLength(1);
    for (const line of [".kiro", ".kiro/", "/.kiro/", ".kiro/*", ".kiro*"]) {
      expect(checkKiroDir({ ...ok, gitignore: `x\n${line}\n` })).toHaveLength(1);
    }
  });
});

describe("checkSpecFiles", () => {
  const body = "x".repeat(80);
  const all = new Map<string, string>(
    [...SPEC_FILES, ...STEERING_FILES].map((f) => [f, body]),
  );
  all.set(SPEC_FILES[0]!, `## R1: A\n${body}`);
  all.set(SPEC_FILES[2]!, `- [x] 1. Do it\n${body}`);

  it("passes complete specs", () => {
    expect(checkSpecFiles((p) => all.get(p))).toEqual([]);
  });

  it("flags missing and empty files", () => {
    const f = checkSpecFiles((p) => (p === SPEC_FILES[1] ? undefined : p === STEERING_FILES[0] ? "" : all.get(p)));
    expect(f.map((x) => x.detail).sort()).toEqual(["empty or too short", "missing"]);
  });
});

describe("task ticks", () => {
  it("parses ticks", () => {
    expect(parseTasks("- [x] 1. a\n- [ ] 2. b")).toEqual([
      { number: 1, ticked: true, line: 1 },
      { number: 2, ticked: false, line: 2 },
    ]);
  });

  it("flags a ticked task with missing files", () => {
    const f = checkTaskTicks("- [x] 12. render", () => false, {});
    expect(f).toHaveLength(1);
    expect(f[0]!.detail).toContain("render.yaml");
  });

  it("ignores unticked tasks and accepts present evidence", () => {
    expect(checkTaskTicks("- [ ] 12. render", () => false, {})).toEqual([]);
    expect(checkTaskTicks("- [x] 12. render", () => true, {})).toEqual([]);
  });

  it("requires the rules:check script for task 11", () => {
    expect(checkTaskTicks("- [x] 11. rules", () => true, {})).toHaveLength(1);
    expect(checkTaskTicks("- [x] 11. rules", () => true, { "rules:check": "x" })).toEqual([]);
  });
});

describe("isTextFile", () => {
  it("selects text, skips lockfile and binaries", () => {
    expect(isTextFile("src/a.ts")).toBe(true);
    expect(isTextFile("LICENSE")).toBe(true);
    expect(isTextFile("package-lock.json")).toBe(false);
    expect(isTextFile("a.png")).toBe(false);
  });
});
