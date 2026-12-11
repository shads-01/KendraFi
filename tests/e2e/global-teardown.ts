// The chain-failure Next dev server (distDir .next-e2e-chain-failure) rewrites the tracked next-env.d.ts; put it back.
import { readFileSync, writeFileSync } from "node:fs";

export default function restoreNextEnv() {
  const file = "next-env.d.ts";
  writeFileSync(file, readFileSync(file, "utf8").replace("./.next-e2e-chain-failure/types/", "./.next/types/"));
}
