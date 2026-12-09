#!/usr/bin/env node
// Cross-platform Python launcher: prefers the repo .venv (Windows or POSIX layout), else system Python.
// Usage: node scripts/run-python.js <script.py> [args...]   |   node scripts/run-python.js --check
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function resolvePython() {
  const venv = [
    path.join(ROOT, ".venv", "Scripts", "python.exe"),
    path.join(ROOT, ".venv", "bin", "python3"),
    path.join(ROOT, ".venv", "bin", "python"),
  ].find((p) => fs.existsSync(p));
  if (venv) return venv;
  const system = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
  return system.find((cmd) => spawnSync(cmd, ["--version"], { stdio: "ignore" }).status === 0);
}

const python = resolvePython();
if (!python) {
  console.error("run-python: no Python interpreter found (.venv or PATH)");
  process.exit(1);
}

const args = process.argv.slice(2);
if (args[0] === "--check") {
  const r = spawnSync(python, ["-c", "import sys; print(sys.executable, sys.version.split()[0])"], { encoding: "utf8" });
  process.stdout.write(r.stdout || r.stderr);
  process.exit(r.status ?? 1);
}
if (args.length === 0) {
  console.error("usage: node scripts/run-python.js <script.py> [args...] | --check");
  process.exit(2);
}
const r = spawnSync(python, args, { cwd: ROOT, stdio: "inherit" });
process.exit(r.status ?? 1);
