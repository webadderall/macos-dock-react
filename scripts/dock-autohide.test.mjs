import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import {
  autohideTravel,
  sampleAutohide,
  startAutohideTransition,
} from "../src/dockAutohide.ts";

const geometry = {
  tileSize: 31,
  distanceTop: 2,
  distanceBottom: 7,
  currentFish: 0,
  revealTarget: 31,
  timeModifier: 1,
};

test("matches the native autohide arithmetic", { skip: process.env.DOCK_NATIVE_TESTS !== "1" }, () => {
  // Swift lets the reference use Darwin libm and fused multiply-add, as the
  // arm64e instructions do. The pi bits come from Dock's __TEXT,__const.
  const reference = execFileSync("swift", ["-e", `
    import Foundation
    let pi = Double(bitPattern: 0x400921fb60000000)
    for modifier: Float in [0, 0.625, 1, 1.375] {
        for from: Float in [0, 0.125, 0.5, 0.875, 1] {
            for hidden in [false, true] {
                let to: Float = hidden ? 1 : 0
                let offset = Float(Double(from) * 50)
                let distance = hidden ? abs(offset - 40) : abs(31 - (40 - offset))
                let duration = Float(floor(log(1 + Double(distance) * 0.5) + 1) * Double(modifier * 60))
                for index in -1...129 {
                    let now = Double(duration) * Double(index) / 128
                    let elapsed = max(0, min(Double(duration), now))
                    let ended = elapsed == Double(duration)
                    let sampled: Float = if ended {
                        to
                    } else {
                        Float(Double(from).addingProduct(
                            Double(to - from),
                            0.5.addingProduct(-0.5, cos(elapsed * pi / Double(duration)))
                        ))
                    }
                    print(modifier, from, hidden ? 1 : 0, duration, now, sampled.bitPattern, ended ? 1 : 0)
                }
            }
        }
    }
  `], { encoding: "utf8" });

  const buffer = Buffer.alloc(4);
  for (const row of reference.trim().split("\n")) {
    const [timeModifier, from, hide, durationMs, timeMs, expectedBits, finished] =
      row.split(" ").map(Number);
    const transition = startAutohideTransition({ ...geometry, timeModifier }, from, !!hide, 0);
    const sample = sampleAutohide(transition, timeMs);
    buffer.writeFloatLE(sample.fraction);
    assert.equal(transition.durationMs, durationMs, row);
    assert.equal(sample.finished, !!finished, row);
    assert.equal(buffer.readUInt32LE(), expectedBits, row);
  }
});

test("reverses from the last rendered fraction and settles at the reveal endpoint", () => {
  assert.equal(autohideTravel(geometry), 50);
  const hide = startAutohideTransition(geometry, 0, true, 100);
  assert.equal(hide.durationMs, 240);
  const middle = sampleAutohide(hide, 168).fraction;
  const reveal = startAutohideTransition(geometry, middle, false, 168);
  assert.equal(sampleAutohide(reveal, 168).fraction, middle);
  assert.deepEqual(sampleAutohide(reveal, 168 + reveal.durationMs), { fraction: 0, finished: true });
});
