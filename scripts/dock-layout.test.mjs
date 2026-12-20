import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CAPTURED_SHELF_WIDTH, layoutDock } from "../src/dockLayout.ts";
import { paintDockGlass } from "../src/dockGlass/render.mjs";

const native = process.env.DOCK_NATIVE_TESTS === "1";
const list = Array.from({ length: 43 }, (_, i) => ({
  id: String(i),
  kind: [32, 40].includes(i) ? "separator" : i === 41 ? "folder" : i === 42 ? "trash" : "app",
}));

test("the item layout reproduces all captured icons and both dividers", { skip: !native }, () => {
  const archive = JSON.parse(readFileSync(new URL("../public/dock-layers.json", import.meta.url), "utf8"));
  const layout = layoutDock(archive.itemOrder);
  assert.equal(layout.width, archive.shelf.width);
  assert.equal(layout.height, archive.shelf.height);
  const tiles = layout.entries.filter(({ item }) => item.kind !== "separator");
  assert.deepEqual(tiles.map(({ item, frame }) => ({ id: item.id, frame })),
    archive.tiles.map(({ id, frame }) => ({ id, frame })));
  const dividers = layout.entries.filter(({ item }) => item.kind === "separator");
  assert.deepEqual(dividers.map(({ frame }) => frame), archive.separators.map(({ frame }) => frame).reverse());
});

test("adding or removing icons moves dividers and collapses empty groups", () => {

  const original = layoutDock(list);
  assert.equal(original.width, 1394);
  assert.equal(original.height, 45);
  const trimmed = layoutDock(list.slice(1));
  assert.equal(trimmed.width, original.width - 33);
  const before = original.entries.find(({ item }) => item.kind === "separator");
  const after = trimmed.entries.find(({ item }) => item.id === before.item.id);
  assert.equal(after.frame.x, before.frame.x - 33);
  const withNew = layoutDock([{ id: "new", kind: "app" }, ...trimmed.entries.map(({ item }) => item)]);
  assert.equal(withNew.width, original.width);
  const noApps = layoutDock(list.filter(({ kind }) => kind !== "app"));
  assert.deepEqual(noApps.entries.map(({ item }) => item.kind), ["folder", "trash"]);
  assert.equal(layoutDock([{ id: "separator", kind: "separator" }]).width, 0);
  const crowded = layoutDock([...list, { id: "new" }], { maxWidth: CAPTURED_SHELF_WIDTH });
  assert.ok(crowded.width <= CAPTURED_SHELF_WIDTH && crowded.tileSize < 31);
});

for (const scale of [1, 2]) {
  test(`the resized ${scale}× glass keeps the corners and follows the new shelf width`, () => {
    const width = 1470 * scale;
    const height = 956 * scale;
    const original = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < original.length; i += 4) original.set([68, 105, 142, 255], i);
    const requested = layoutDock([{ id: "one" }, { id: "divider", kind: "separator" }, { id: "two" }]);
    const left = Math.floor((1470 - requested.width) / 2);
    const rendered = original.slice();
    paintDockGlass(rendered, width, height, { left, width: requested.width });
    const bottom = (height - 23 * scale) * width;
    const read = (pixels, x) => pixels.subarray(4 * (bottom + x * scale), 4 * (bottom + x * scale) + 4);
    assert.notDeepEqual(read(rendered, 735), read(original, 735));
    assert.deepEqual(read(rendered, left - 2), read(original, left - 2));
    assert.deepEqual(read(rendered, left + requested.width + 2), read(original, left + requested.width + 2));

    const full = original.slice();
    paintDockGlass(full, width, height);
    const position = ((height - 44 * scale) * width + (left + 8) * scale) * 4;
    const matchingCorner = ((height - 44 * scale) * width + (38 + 8) * scale) * 4;
    for (let channel = 0; channel < 4; channel++) {
      assert.ok(Math.abs(rendered[position + channel] - full[matchingCorner + channel]) <= 2);
    }
  });
}

test("compact live shelves center icons and dividers while exports keep their reference height", () => {
  for (const tileSize of [20, 24, 28, 31]) {
    const live = layoutDock(list, { tileSize });
    assert.equal(live.height, tileSize + 14);
    for (const { frame } of live.entries) {
      assert.equal(frame.y, live.height - frame.height - frame.y);
    }
    const exported = layoutDock(list, { tileSize, minHeight: 45 });
    assert.equal(exported.height, 45);
    assert.equal(exported.entries[0].frame.y + tileSize, 38);
  }
});
