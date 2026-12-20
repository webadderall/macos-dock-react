import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [appearance, adaptation] = process.argv.slice(2);
if (
  process.argv.length !== 4 ||
  !["light", "dark"].includes(appearance) ||
  !["adaptive", "nonadaptive"].includes(adaptation)
) {
  console.error("Usage: node scripts/read-native-dock-material.mjs <light|dark> <adaptive|nonadaptive>");
  process.exit(2);
}

const source = fileURLToPath(new URL("./native-material/", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "dock-material-"));
try {
  const object = join(scratch, "bridge.o");
  const probe = join(scratch, "probe");
  execFileSync("clang", ["-Wall", "-Wextra", "-c", join(source, "bridge.c"), "-o", object]);
  execFileSync("swiftc", [
    "-import-objc-header", join(source, "bridge.h"), join(source, "main.swift"), object, "-o", probe,
  ]);
  execFileSync(probe, [appearance, adaptation], { stdio: ["ignore", "inherit", "inherit"] });
} finally {
  rmSync(scratch, { recursive: true });
}
