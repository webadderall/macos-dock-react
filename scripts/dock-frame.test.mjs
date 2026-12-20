import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { blendDockDivider, frameBounds, frameScale, readDockPngLayout } from "../src/dockFrame.ts";

function command(program, args, input) {
  const result = spawnSync(program, args, { input, maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

function decodePNG(png) {
  return command("ffmpeg", [
    "-loglevel", "error", "-f", "png_pipe", "-i", "pipe:0",
    "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1",
  ], png);
}

test("uploaded PNG headers match the archived display at either scale", async () => {
  const frameLayout = { displayWidth: 1470, displayHeight: 956, shelfX: 38, shelfY: 911 };
  const standard = readFileSync("public/sample-frames/color-bands-1470x956.png");
  const retina = readFileSync("public/sample-frames/checkerboard-2940x1912.png");
  assert.deepEqual(await readDockPngLayout(new Blob([standard]), frameLayout), {
    width: 1470, height: 956, scale: 1,
  });
  assert.deepEqual(await readDockPngLayout(new Blob([retina]), frameLayout), {
    width: 2940, height: 1912, scale: 2,
  });
  await assert.rejects(readDockPngLayout(new Blob([standard.subarray(0, 23)]), frameLayout), /Select a PNG frame/);
  await assert.rejects(readDockPngLayout(new Blob(["not a PNG"], { type: "image/png" }), frameLayout), /Select a PNG frame/);

  const croppedHeader = Buffer.from(standard.subarray(0, 24));
  croppedHeader.writeUInt32BE(1080, 20);
  await assert.rejects(readDockPngLayout(new Blob([croppedHeader]), frameLayout), /Use a full-display PNG/);
});

test("browser divider arithmetic matches the native shelf at both scales", { skip: process.env.DOCK_NATIVE_TESTS !== "1" }, () => {
  const temp = mkdtempSync(join(tmpdir(), "dock-frame-test-"));
  try {
    const binary = join(temp, "render-shelf");
    command("swiftc", ["-swift-version", "6", "scripts/render-native-dock-glass.swift", "-o", binary]);
    const archives = readdirSync(".native-dock")
      .filter((filename) => /^DockLayerDump\d+(?:\.\d+)?\.caar$/.test(filename))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    assert.ok(archives.length, "A local Dock layer archive is required for this check.");
    const archive = join(".native-dock", archives[0]);
    const { frameLayout, separators } = JSON.parse(readFileSync("public/dock-layers.json", "utf8"));
    assert.equal(separators.length, 2);
    for (const sample of ["color-bands-1470x956.png", "checkerboard-2940x1912.png"]) {
      const frame = readFileSync(join("public/sample-frames", sample));
      const width = frame.readUInt32BE(16);
      const height = frame.readUInt32BE(20);
      const scale = frameScale(width, height, frameLayout);
      const glass = decodePNG(command(binary, [archive, "--glass-only"], frame));
      const native = decodePNG(command(binary, [archive], frame));
      const browser = new Uint8ClampedArray(glass);
      const actual = Buffer.from(browser.buffer);
      let checked = 0;
      for (const divider of separators) {
        const rect = frameBounds(divider.frame, frameLayout, scale);
        blendDockDivider(browser, width, height, divider, rect);
        for (let y = rect.y; y < rect.y + rect.height; y++) {
          const start = (y * width + rect.x) * 4;
          const end = start + rect.width * 4;
          assert.equal(Buffer.compare(actual.subarray(start, end), native.subarray(start, end)), 0,
            `${sample} divider at (${rect.x}, ${y})`);
          checked += rect.width;
        }
      }
      assert.equal(checked, 66 * scale * scale);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
