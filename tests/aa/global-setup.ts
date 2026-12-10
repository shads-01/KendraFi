import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

// The worker keeps its own pinned lockfile (no root-manifest edit). Root CI runs only `npm ci`,
// so install the worker's dependencies from worker/package-lock.json before the suite imports them.
export default function setup() {
  const worker = path.resolve(__dirname, "../../worker");
  if (!existsSync(path.join(worker, "node_modules", "viem"))) {
    execFileSync("npm", ["--prefix", worker, "ci", "--no-audit", "--no-fund"], { stdio: "inherit" });
  }
}
