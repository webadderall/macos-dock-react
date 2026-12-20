import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { dockMagnification, magnifyDockTile, startMagnificationTransition, warpDockCoordinate } from "../src/dockMagnification.ts";
import { sampleAutohide } from "../src/dockAutohide.ts";

test("matches the installed Dock's magnification duration and horizontal warp", { skip: process.env.DOCK_NATIVE_TESTS !== "1" }, () => {
  const rows = execFileSync("swift", ["-e", `
    import Foundation
    let pi = Float(bitPattern: 0x40490fdb)
    let tile: Float = 31
    let radius = 3 * tile
    for large: Float in [32, 64, 97, 128] {
        for fraction: Float in [0, 0.125, 0.5, 0.875, 1] {
            let currentFish = (large - tile) * fraction
            let start = floor(log(1 + Double(abs(large - (tile + currentFish))) * 0.5) * 42 + 1)
            let stop = floor(log(1 + Double(abs(tile - (tile + currentFish))) * 0.5) * 42 + 1)
            let amplitude = Float(Double(large - tile) * 0.5
                / sin(Double(tile) * 0.5 * Double(pi) / (2 * Double(radius))) * Double(fraction))
            for center: Float in [14.75, 319, 831.5, 1376.5] {
                for index in -100...100 {
                    let x = center + Float(index) + Float(index & 3) * 0.1875
                    let relative = x - center
                    let warped: Float = if relative <= -radius {
                        x - amplitude
                    } else if relative >= radius {
                        x + amplitude
                    } else {
                        x.addingProduct(amplitude, sinf((relative * pi / radius) * 0.5))
                    }
                    print(large, fraction, center, x, start, stop, warped.bitPattern)
                }
            }
        }
    }
  `], { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 });

  const buffer = Buffer.alloc(4);
  for (const row of rows.trim().split("\n")) {
    const [large, fraction, center, x, start, stop, expected] = row.split(" ").map(Number);
    const lens = dockMagnification(31, large, center, fraction);
    buffer.writeFloatLE(warpDockCoordinate(x, lens));
    assert.equal(buffer.readUInt32LE(), expected, row);
    assert.equal(startMagnificationTransition(31, large, fraction, true, 0).durationMs, start, row);
    assert.equal(startMagnificationTransition(31, large, fraction, false, 0).durationMs, stop, row);
  }
});

test("leaving the Dock reverses a hover magnification from its current value", () => {
  const enter = startMagnificationTransition(31, 64, 0, true, 10);
  const midway = sampleAutohide(enter, 70).fraction;
  const leave = startMagnificationTransition(31, 64, midway, false, 70);
  assert.equal(sampleAutohide(leave, 70).fraction, midway);
  assert.deepEqual(sampleAutohide(leave, 70 + leave.durationMs), { fraction: 0, finished: true });
});

test("a centered tile reaches the requested size and keeps its bottom edge", () => {
  const lens = dockMagnification(31, 64, 114.5, 1);
  const frame = magnifyDockTile(99, 12, 31, 31, lens);
  assert.equal(frame.width, 64);
  assert.equal(frame.height, 64);
  assert.equal(frame.y + frame.height, 43);
});
