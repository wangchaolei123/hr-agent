import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = join(process.cwd(), "src");
const files = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    const stat = statSync(file);
    if (stat.isDirectory()) {
      walk(file);
    } else if (/\.test\.ts$/.test(name)) {
      files.push(file);
    }
  }
}

try {
  walk(root);
} catch {
  console.log("No src directory found, skipping tests.");
  process.exit(0);
}

if (files.length === 0) {
  console.log("No test files found, skipping tests.");
  process.exit(0);
}

const result = spawnSync("tsx", ["--test", ...files], {
  stdio: "inherit",
  shell: process.platform === "win32",
});

process.exit(result.status ?? 1);
