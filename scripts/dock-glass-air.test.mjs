import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { constantBuffer, createAirRuntime, discarded } from "./dock-glass-air-runtime.mjs";
import { encodePng } from "./generate-dock-sample-frames.mjs";
import { prepareDockBackdropLevelOne, prepareDockBackdropLevelZero } from "../src/dockGlassBackdrop.ts";
import { paintDockGlass } from "../src/dockGlass/render.mjs";
import { blendDockDivider, frameBounds } from "../src/dockFrame.ts";
import { drawHighlights, readHighlightDraws } from "./dock-glass-coverage.mjs";

function run(program, args, { input, env = process.env } = {}) {
  const result = spawnSync(program, args, { env, input, maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr.toString());
  return result;
}

function binding(trace, name, length, mode) {
  const matches = trace.matchAll(new RegExp(`^binding ${name} length=${length} value=([0-9a-f]+)$`, "gm"));
  const bytes = Array.from(matches, (match) => Buffer.from(match[1], "hex"))
    .find((value) => value.length === length && (mode === undefined || value.readFloatLE(8) === mode));
  assert.ok(bytes, `Missing native ${name} binding`);
  return constantBuffer(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

function solidReference(native, archive, width, height, channels) {
  const frame = encodePng(width, height, (_x, _y, row, offset) => row.set(channels, offset));
  const { stdout: png } = run(native, [archive, "--background-only"], { input: frame });
  return run("ffmpeg", [
    "-loglevel", "error", "-f", "png_pipe", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ], { input: png }).stdout;
}

function decodeRGBA(png) {
  return run("ffmpeg", [
    "-loglevel", "error", "-f", "png_pipe", "-i", "pipe:0",
    "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1",
  ], { input: png }).stdout;
}

async function checkHighlights(native, archive, trace, env, directory) {
  const { stdout: ir } = run(process.execPath, [
    "scripts/read-native-glass-shader.mjs", "--quartzcore",
    "_ZN10UberShaderIDhDhE24sdf_diffuse_kf_highlightEDv4_DhS1_S1_S1_S1_S1_S1_S1_",
  ], { env });
  const { stdout: module } = run("python3", ["scripts/lower-dock-glass-air.py", "highlight"], { input: ir });
  const shader = await import(`data:text/javascript;base64,${module.toString("base64")}`);
  const factories = new Map();
  for (const scale of [1, 2]) {
    const width = 1470 * scale;
    const height = 956 * scale;
    const frame = noiseFrame(width, height);
    const background = run(native, [archive, "--background-only"], { input: frame }).stdout;
    const nativePass = run(native, [archive, "--glass-only"], {
      input: frame, env: { ...env, DYLD_INSERT_LIBRARIES: trace, DOCK_ARCHIVE_HIGHLIGHTS: directory },
    });
    const desktop = decodeRGBA(background);
    const reference = decodeRGBA(nativePass.stdout);
    const candidate = new Uint8ClampedArray(desktop);
    const draws = readHighlightDraws(nativePass.stderr.toString());
    for (const { shader: name } of draws) {
      if (factories.has(name)) continue;
      const { stdout: fragment } = run(process.execPath, [
        "scripts/read-native-glass-shader.mjs", "--library", join(directory, `${name}.metallib`), name,
      ], { env });
      const stage = name.endsWith("_Iscd") ? "highlight-corners" : "highlight-edges";
      const { stdout: lowered } = run("python3", ["scripts/lower-dock-glass-air.py", stage], { input: fragment });
      const { createArchivedHighlightShader } = await import(`data:text/javascript;base64,${lowered.toString("base64")}`);
      factories.set(name, createArchivedHighlightShader);
    }
    drawHighlights(candidate, width, height, draws, shader.createHighlightShader, factories);
    const actual = Buffer.from(candidate.buffer);
    let changed = 0;
    for (let y = height - 45 * scale; y < height; y++) {
      const left = 4 * (y * width + 125 * scale);
      const right = 4 * (y * width + 1345 * scale);
      const expected = reference.subarray(left, right);
      assert.equal(Buffer.compare(actual.subarray(left, right), expected), 0, `${scale}× straight highlight at row ${y}`);
      if (!desktop.subarray(left, right).equals(expected)) changed++;
    }
    assert.ok(changed > 0);
  }
}

function noiseFrame(width, height) {
  return encodePng(width, height, (x, y, row, offset) => {
    let value = Math.imul(x + Math.imul(y, width) + 1, 0x9e3779b9);
    value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
    value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
    value ^= value >>> 15;
    row[offset] = value >>> 2;
    row[offset + 1] = value >>> 11;
    row[offset + 2] = value >>> 23;
  });
}

function checkBackdropLevels(native, archive, tracer, directory, scale, sample) {
  const width = 1470 * scale;
  const height = 956 * scale;
  for (const [name, frame] of [["noise", noiseFrame(width, height)], [sample, readFileSync(join("public/sample-frames", sample))]]) {
    run(native, [archive, "--background-only"], {
      env: { ...process.env, DYLD_INSERT_LIBRARIES: tracer, DOCK_TRACE_SYNTHETIC_STAGES: directory },
      input: frame,
    });
    const raw = run("ffmpeg", [
      "-loglevel", "error", "-f", "png_pipe", "-i", "pipe:0",
      "-f", "rawvideo", "-pix_fmt", "bgra", "pipe:1",
    ], { input: frame }).stdout;
    const base = prepareDockBackdropLevelZero(new Uint8ClampedArray(raw), width, height);
    for (const [level, result] of [base, prepareDockBackdropLevelOne(base)].entries()) {
      const reference = readFileSync(join(directory, `backdrop-${result.width}x${result.height}-level${level}.bgra`));
      assert.equal(Buffer.compare(Buffer.from(result.pixels), reference), 0, `${name} at ${scale}×, backdrop level ${level}`);
    }
  }
}

function checkPortableShelf(native, archive, context) {
  const { frameLayout, separators, shelf } = JSON.parse(readFileSync("public/dock-layers.json", "utf8"));
  const { displayWidth, displayHeight } = frameLayout;
  for (const [scale, sample] of [[1, "color-bands-1470x956.png"], [2, "checkerboard-2940x1912.png"]]) {
    const width = displayWidth * scale;
    const height = displayHeight * scale;
    for (const [name, input] of [[sample, readFileSync(join("public/sample-frames", sample))], ["noise", noiseFrame(width, height)]]) {
      const expected = decodeRGBA(run(native, [archive], { input }).stdout);
      const actual = new Uint8ClampedArray(decodeRGBA(input));
      paintDockGlass(actual, width, height);
      for (const divider of separators) {
        blendDockDivider(actual, width, height, divider, frameBounds(divider.frame, frameLayout, scale));
      }
      let different = 0;
      let maxDelta = 0;
      for (let pixel = 0; pixel < expected.length; pixel += 4) {
        let delta = 0;
        for (let channel = 0; channel < 4; channel++) {
          delta = Math.max(delta, Math.abs(actual[pixel + channel] - expected[pixel + channel]));
        }
        if (delta !== 0) different++;
        maxDelta = Math.max(maxDelta, delta);
      }
      // Count differences across the whole frame against the much smaller shelf.
      const shelfPixels = shelf.width * shelf.height * scale ** 2;
      const fraction = different / shelfPixels;
      const label = `${name} at ${scale}×: ${different}/${shelfPixels} pixels differ, max channel delta ${maxDelta}`;
      context.diagnostic(label);
      assert.ok(fraction <= 0.001, label);
      assert.ok(maxDelta <= 2, label);
    }
  }
}

test("portable Dock glass and dividers match the native shelf within tolerance", { skip: process.env.DOCK_NATIVE_TESTS !== "1" }, async (context) => {
  const temp = mkdtempSync(join(tmpdir(), "dock-glass-air-"));
  try {
    const llvm = "/opt/homebrew/opt/llvm@22/bin/llvm-dis";
    const env = { ...process.env, DOCK_LLVM_DIS: process.env.DOCK_LLVM_DIS ?? (existsSync(llvm) ? llvm : "llvm-dis") };
    const { stdout: ir } = run(process.execPath, [
      "scripts/read-native-glass-shader.mjs", "--quartzcore", "glass_background_sdf_cr_lph",
    ], { env });
    const { stdout } = run("python3", ["scripts/lower-dock-glass-air.py"], { input: ir });
    const generated = `data:text/javascript;base64,${stdout.toString("base64")}`;
    const native = join(temp, "render");
    const trace = join(temp, "trace.dylib");
    run("swiftc", ["-swift-version", "6", "scripts/render-native-dock-glass.swift", "-o", native]);
    run("clang", [
      "-dynamiclib", "-fobjc-arc", "scripts/native-material/trace-metal.m",
      "-framework", "Foundation", "-framework", "Metal", "-o", trace,
    ]);
    const archives = readdirSync(".native-dock", { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^DockLayerDump\d+(?:\.\d+)?\.caar$/.test(entry.name))
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
    assert.ok(archives.length, "A local Dock layer archive is required for this check.");
    const { createGlassShader } = await import(generated);
    const archive = join(".native-dock", archives[0].name);
    for (const [sample, scale] of [["color-bands-1470x956.png", 1], ["checkerboard-2940x1912.png", 2]]) {
      checkBackdropLevels(native, archive, trace, temp, scale, sample);
      const { stderr } = run(native, [archive], {
        env: { ...process.env, DYLD_INSERT_LIBRARIES: trace },
        input: readFileSync(join("public/sample-frames", sample)),
      });
      const text = stderr.toString();
      assert.ok(text.includes("pipeline glass_background_sdf_cr_lph vertex=sdf_filter_vert_lph"));
      const texture = { width: 704 * scale, height: 64 };
      assert.ok(text.includes(`texture 3 ${texture.width}x64 format=80 levels=2`));
      const box = binding(text, "f1", 288, 0);
      const corners = binding(text, "f1", 288, 4);
      const extended = binding(text, "f9", 28);
      const edr = binding(text, "f6", 2);
      const width = 1470 * scale;
      const height = 956 * scale;
      const colors = [
        [0, 0, 0], [255, 255, 255], [50, 200, 140], [113, 97, 207],
        [252, 7, 171], [128, 128, 128], [20, 11, 213],
      ];
      for (const channels of colors) {
        const normalized = channels.map((channel) => Math.f16round(channel / 255));
        const shader = createGlassShader(createAirRuntime({
          // All taps in the uniform interior of this frame have the same value.
          sample(_texture, _sampler, uv) {
            assert.ok(uv.every(Number.isFinite));
            return [[...normalized, 1], 0];
          },
          derivative(distance) {
            assert.ok(Number.isFinite(distance));
            return 1 / scale;
          },
        }));
        const [inside] = shader.computeSdf([50, 0], 4, corners, 0);
        const [outside] = shader.computeSdf([698, 23], 4, corners, 0);
        assert.ok(inside < 0 && outside > 0);
        const reference = solidReference(native, archive, width, height, channels);
        for (const point of [430, 675, 750, 1020]) {
          const x = point * scale;
          const y = height - 22 * scale - 1;
          const destination = (y * width + x) * 3;
          const sdf = [(x + 0.5) / scale - 735, 22.5 - (height - y - 0.5) / scale];
          const rgba = shader.glassBackground([0, 0, 0, 1], sdf, [0.5, 0.25], texture, box, extended, edr);
          assert.equal(rgba[3], 1);
          assert.deepEqual(rgba.slice(0, 3).map((value) => Math.round(value * 255)),
            Array.from(reference.subarray(destination, destination + 3)), `${scale}× at (${x}, ${y})`);
        }
        assert.throws(
          () => shader.glassBackground([0, 0, 0, 1], [720, 30], [0.5, 0.5], texture, box, extended, edr),
          (error) => error === discarded,
        );
      }
    }
    await checkHighlights(native, archive, trace, env, temp);
    checkPortableShelf(native, archive, context);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
