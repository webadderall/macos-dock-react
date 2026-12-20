import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const quartzCore = process.argv[2] === "--quartzcore";
const archive = process.argv[2] === "--library";
const libraryPath = archive ? process.argv[3] : quartzCore
  ? "/System/Library/Frameworks/QuartzCore.framework/Resources/default.metallib"
  : "/System/Library/PrivateFrameworks/RenderBox.framework/Versions/A/Resources/default.metallib";
const renderBoxShaders = ["displacementMap_v1", "glassBackground_v1", "glassForeground_v1"];
const shader = process.argv[archive ? 4 : quartzCore ? 3 : 2];
if (!shader || !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(shader) || (!archive && !quartzCore && !renderBoxShaders.includes(shader))) {
  console.error("Usage: node scripts/read-native-glass-shader.mjs [--quartzcore | --library <path>] <function>");
  process.exit(2);
}

const library = readFileSync(libraryPath);
const wrapperMagic = Buffer.from("dec0170b", "hex");
const bitcodeMagic = Buffer.from("4243c0de", "hex");
const shaderName = Buffer.from(shader, "utf8");
const llvmDis = process.env.DOCK_LLVM_DIS || "llvm-dis";

for (let cursor = library.indexOf(wrapperMagic); cursor !== -1;
  cursor = library.indexOf(wrapperMagic, cursor + wrapperMagic.length)) {
  if (cursor + 20 > library.length) break;
  const offset = library.readUInt32LE(cursor + 8);
  const size = library.readUInt32LE(cursor + 12);
  const start = cursor + offset;
  const end = start + size;
  if (offset < 20 || end > library.length || size < 4) continue;
  if (!library.subarray(start, start + 4).equals(bitcodeMagic)) continue;

  const bitcode = library.subarray(start, end);
  if (!bitcode.includes(shaderName)) continue;
  const ir = execFileSync(llvmDis, ["-o", "-", "-"], { input: bitcode, encoding: "utf8" });
  if (ir.split("\n").some((line) => line.startsWith("define ") && line.includes(`@${shader}(`))) {
    process.stdout.write(ir);
    process.exitCode = 0;
    break;
  }
}

if (process.exitCode === undefined) {
  console.error(`Could not find the ${shader} definition in ${libraryPath}.`);
  process.exitCode = 1;
}
