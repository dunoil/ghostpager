import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface Finding {
  rule: string;
  file: string;
  line?: number;
  detail: string;
}

// Dash characters are written as escapes so this file does not trip its own rule.
const EM_DASH = "\u2014";
const EN_DASH = "\u2013";

const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "AWS access key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "secret key (sk- style)", re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: "bearer token", re: /\bBearer\s+[A-Za-z0-9._~+/-]{30,}=*/ },
  {
    name: "assigned secret value",
    re: /\b(?:api[_-]?key|secret|token|password|passwd)\b["']?\s*[:=]\s*["'][A-Za-z0-9/+_-]{20,}["']/i,
  },
];

const TEXT_EXTENSIONS = new Set([
  ".ts", ".js", ".mjs", ".cjs", ".json", ".md", ".html", ".css", ".yaml", ".yml", ".txt",
]);
const TEXT_NAMES = new Set(["LICENSE", ".gitignore"]);
const SKIP_FILES = new Set(["package-lock.json"]);

export function isTextFile(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  if (SKIP_FILES.has(base)) return false;
  if (TEXT_NAMES.has(base)) return true;
  const dot = base.lastIndexOf(".");
  return dot >= 0 && TEXT_EXTENSIONS.has(base.slice(dot));
}

export function findDashes(file: string, text: string): Finding[] {
  const out: Finding[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.includes(EM_DASH)) {
      out.push({ rule: "no-dashes", file, line: i + 1, detail: "em dash" });
    }
    if (line.includes(EN_DASH)) {
      out.push({ rule: "no-dashes", file, line: i + 1, detail: "en dash" });
    }
  });
  return out;
}

export function findSecrets(file: string, text: string): Finding[] {
  const out: Finding[] = [];
  text.split("\n").forEach((line, i) => {
    for (const { name, re } of SECRET_PATTERNS) {
      if (re.test(line)) {
        out.push({ rule: "no-secrets", file, line: i + 1, detail: name });
      }
    }
  });
  return out;
}

export function checkKiroDir(opts: {
  kiroPresent: boolean;
  trackedFiles: string[];
  gitignore: string;
}): Finding[] {
  const out: Finding[] = [];
  if (!opts.kiroPresent) {
    out.push({ rule: "kiro-dir", file: ".kiro", detail: "directory missing at repo root" });
  }
  if (!opts.trackedFiles.some((f) => f.startsWith(".kiro/"))) {
    out.push({ rule: "kiro-dir", file: ".kiro", detail: "no tracked files under .kiro" });
  }
  opts.gitignore.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (/^\/?\.kiro(\/(\*{0,2})?)?$/.test(line) || line === ".kiro*" || line === "/.kiro*") {
      out.push({ rule: "kiro-dir", file: ".gitignore", line: i + 1, detail: ".kiro is gitignored" });
    }
  });
  return out;
}

export const SPEC_FILES = [
  ".kiro/specs/ghostpager/requirements.md",
  ".kiro/specs/ghostpager/design.md",
  ".kiro/specs/ghostpager/tasks.md",
];
export const STEERING_FILES = [
  ".kiro/steering/product.md",
  ".kiro/steering/tech.md",
  ".kiro/steering/structure.md",
];

export function checkSpecFiles(read: (path: string) => string | undefined): Finding[] {
  const out: Finding[] = [];
  for (const file of [...SPEC_FILES, ...STEERING_FILES]) {
    const text = read(file);
    if (text === undefined) {
      out.push({ rule: "spec-files", file, detail: "missing" });
    } else if (text.trim().length < 50) {
      out.push({ rule: "spec-files", file, detail: "empty or too short" });
    }
  }
  const req = read(SPEC_FILES[0]!);
  if (req !== undefined && !/^## R\d+/m.test(req)) {
    out.push({ rule: "spec-files", file: SPEC_FILES[0]!, detail: "no requirement headings (## R<n>)" });
  }
  const tasks = read(SPEC_FILES[2]!);
  if (tasks !== undefined && parseTasks(tasks).length === 0) {
    out.push({ rule: "spec-files", file: SPEC_FILES[2]!, detail: "no task checkboxes" });
  }
  return out;
}

export interface TaskLine {
  number: number;
  ticked: boolean;
  line: number;
}

export function parseTasks(text: string): TaskLine[] {
  const out: TaskLine[] = [];
  text.split("\n").forEach((line, i) => {
    const m = /^- \[( |x|X)\] (\d+)\./.exec(line);
    if (m) out.push({ number: Number(m[2]), ticked: m[1] !== " ", line: i + 1 });
  });
  return out;
}

// Files that must exist for a task to count as done. Task 14 (deploy) is not
// file-checkable and is only covered by the live link rule in the README.
export const TASK_EVIDENCE: Record<number, string[]> = {
  1: ["package.json", "tsconfig.json", "vite.config.ts", "src/core/types.ts", "tests/core/types.test.ts"],
  2: ["src/server/config.ts", "tests/server/config.test.ts"],
  3: ["src/server/http.ts", "src/server/router.ts", "tests/server/http.test.ts", "tests/server/router.test.ts"],
  4: [
    "src/store/store.ts", "src/store/file-store.ts", "src/store/memory-store.ts", "src/store/mutex.ts",
    "tests/store/file-store.test.ts", "tests/store/memory-store.test.ts",
  ],
  5: [
    "src/core/time.ts", "src/core/batching.ts", "src/core/urgent.ts", "src/core/validate.ts",
    "tests/core/time.test.ts", "tests/core/batching.test.ts", "tests/core/urgent.test.ts", "tests/core/validate.test.ts",
  ],
  6: ["src/core/digest.ts", "tests/core/digest.test.ts"],
  7: [
    "src/server/api.ts", "src/server/scheduler.ts", "src/server/ratelimit.ts",
    "tests/server/api.test.ts", "tests/server/scheduler.test.ts", "tests/server/ratelimit.test.ts",
  ],
  8: [
    "src/web/index.html", "src/web/main.ts", "src/web/lcd.ts", "src/web/beep.ts", "src/web/theme.ts",
    "src/web/styles.css", "tests/web/lcd.test.ts", "tests/web/beep.test.ts", "tests/web/theme.test.ts",
  ],
  9: ["tests/core/batching.prop.test.ts", "tests/core/urgent.prop.test.ts"],
  10: ["tests/core/validate.test.ts", "tests/server/api.test.ts", "tests/server/ratelimit.test.ts", "tests/core/digest.test.ts"],
  11: ["scripts/rules-check.ts", "tests/scripts/rules-check.test.ts"],
  12: ["render.yaml"],
  13: ["README.md", "docs/KIRO_USAGE.md", "docs/DEMO_NOTES.md"],
};

export function checkTaskTicks(
  tasksText: string,
  exists: (path: string) => boolean,
  packageScripts: Record<string, string>,
): Finding[] {
  const out: Finding[] = [];
  const file = SPEC_FILES[2]!;
  for (const task of parseTasks(tasksText)) {
    if (!task.ticked) continue;
    const evidence = TASK_EVIDENCE[task.number];
    if (evidence === undefined) {
      if (task.number !== 14) {
        out.push({ rule: "task-ticks", file, line: task.line, detail: `task ${task.number} ticked but has no evidence mapping` });
      }
      continue;
    }
    for (const path of evidence) {
      if (!exists(path)) {
        out.push({ rule: "task-ticks", file, line: task.line, detail: `task ${task.number} ticked but ${path} is missing` });
      }
    }
    if (task.number === 11 && !packageScripts["rules:check"]) {
      out.push({ rule: "task-ticks", file, line: task.line, detail: "task 11 ticked but package.json has no rules:check script" });
    }
  }
  return out;
}

function listRepoFiles(root: string): string[] {
  const run = (args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).split("\n").filter((l) => l.length > 0);
  const tracked = run(["ls-files"]);
  const untracked = run(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked, ...untracked])];
}

export function runChecks(root: string): Finding[] {
  const abs = (p: string) => join(root, p);
  const read = (p: string): string | undefined => (existsSync(abs(p)) ? readFileSync(abs(p), "utf8") : undefined);
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((l) => l.length > 0);
  const files = listRepoFiles(root).filter((f) => existsSync(abs(f)));

  const findings: Finding[] = [];
  for (const file of files) {
    if (!isTextFile(file)) continue;
    const text = readFileSync(abs(file), "utf8");
    findings.push(...findDashes(file, text), ...findSecrets(file, text));
  }
  findings.push(
    ...checkKiroDir({ kiroPresent: existsSync(abs(".kiro")), trackedFiles: tracked, gitignore: read(".gitignore") ?? "" }),
    ...checkSpecFiles(read),
  );
  const tasksText = read(SPEC_FILES[2]!);
  if (tasksText !== undefined) {
    let scripts: Record<string, string> = {};
    try {
      scripts = (JSON.parse(read("package.json") ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      findings.push({ rule: "task-ticks", file: "package.json", detail: "invalid JSON" });
    }
    findings.push(...checkTaskTicks(tasksText, (p) => existsSync(abs(p)), scripts));
  }
  return findings;
}

export function formatFinding(f: Finding): string {
  return `${f.rule}: ${f.file}${f.line === undefined ? "" : `:${f.line}`}: ${f.detail}`;
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const findings = runChecks(root);
  for (const f of findings) console.error(formatFinding(f));
  console.log(`rules:check ${findings.length} findings`);
  process.exit(findings.length === 0 ? 0 : 1);
}
