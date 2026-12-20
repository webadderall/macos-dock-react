import { test } from "node:test";
import assert from "node:assert/strict";
import { bounceHeight } from "../src/dockBounce.ts";

test("notification peaks, landings and rest match Dock 26B5091g", () => {
  for (const [time, expected] of [[0,0],[125,.75],[250,1],[500,0],[663,.5],[826,0],[932,.25],[1038,0],[1500,0],[2000,0]]) {
    assert.equal(bounceHeight(time, true), expected);
    assert.equal(bounceHeight(time + 2000, true), expected);
  }
});

test("launches repeat a full parabola every 700 ms", () => {
  for (const time of [0, 700, 1400]) {
    assert.equal(bounceHeight(time, false), 0);
    assert.equal(bounceHeight(time + 175, false), .75);
    assert.equal(bounceHeight(time + 350, false), 1);
  }
});
