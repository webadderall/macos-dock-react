import { prepareDockBackdropLevelOne, prepareDockBackdropLevelZero, roundToHalf } from "../dockGlassBackdrop.ts";
import { drawBackground, drawHighlights } from "./raster.mjs";
import { createGlassShader } from "./generated/background.mjs";
import { createHighlightGeometry } from "./generated/highlightGeometry.mjs";
import { createArchivedHighlightShader as createCornerShader } from "./generated/corners.mjs";
import { createArchivedHighlightShader as createEdgeShader } from "./generated/edges.mjs";
import profiles from "./generated/profiles.json" with { type: "json" };
import { CAPTURED_SHELF_WIDTH, DOCK_SHELF_MIN_WIDTH } from "../dockLayout.ts";

function unpackDraw(draw) {
  const bindings = new Map();
  for (const [name, encoded] of Object.entries(draw.bindings)) {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    bindings.set(name, new DataView(bytes.buffer));
  }
  return { ...draw, bindings };
}

function fitDraw(draw, shelf, scale, textureWidth) {
  const result = unpackDraw(draw);
  if (shelf.left === 38 && shelf.width === CAPTURED_SHELF_WIDTH) return result;

  const leftShift = shelf.left - 38;
  const rightShift = leftShift + shelf.width - CAPTURED_SHELF_WIDTH;
  const centerShift = (leftShift + rightShift) / 2;
  const vertices = result.bindings.get("v1");
  result.bindings.get("f1").setFloat32(0, shelf.width / 2, true);
  // Translate each corner mesh intact. The triangles joining the halves
  // form the straight portion of the shelf and stretch between them.
  for (const index of new Set(draw.index)) {
    const offset = index * 48;
    const shapeX = vertices.getFloat32(offset + 16, true);
    const shift = shapeX < 0 ? leftShift : rightShift;
    vertices.setFloat32(offset, vertices.getFloat32(offset, true) + shift * scale, true);
    vertices.setFloat32(offset + 16, shapeX + shift - centerShift, true);
    vertices.setFloat32(offset + 24, vertices.getFloat32(offset + 24, true) + shift * scale / (2 * textureWidth), true);
  }
  return result;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, t) => a + (b - a) * t;

function sampleLevel({ pixels, width, height }, u, v) {
  const x = clamp(Math.fround(u * width - 0.5), 0, width - 1);
  const y = clamp(Math.fround(v * height - 0.5), 0, height - 1);
  const x0 = Math.floor(x), x1 = Math.min(x0 + 1, width - 1);
  const y0 = Math.floor(y), y1 = Math.min(y0 + 1, height - 1);
  const tx = Math.round((x - x0) * 256) / 256;
  const ty = Math.round((y - y0) * 256) / 256;
  const top = (y0 * width + x0) * 4;
  const right = (x1 - x0) * 4;
  const bottom = (y1 - y0) * width * 4;
  const color = new Array(4);
  for (let channel = 0; channel < 4; channel++) {
    const start = top + channel;
    color[channel] = lerp(
      lerp(pixels[start], pixels[start + right], tx),
      lerp(pixels[start + bottom], pixels[start + bottom + right], tx),
      ty,
    );
  }
  return color;
}

function createBackdropSampler(base, mip) {
  return (_texture, _sampler, [u, v], _normalized, _offset, _explicitLOD, lod) => {
    const weight = clamp(Math.floor(roundToHalf(lod) * 64) / 64, 0, 1);
    const full = sampleLevel(weight === 1 ? mip : base, u, v);
    const reduced = weight > 0 && weight < 1 ? sampleLevel(mip, u, v) : full;
    return [full.map((value, channel) => roundToHalf(Math.round(lerp(value, reduced[channel], weight) * 16) / 4080)), 0];
  };
}

const unorm = Float32Array.from({ length: 256 }, (_, byte) => roundToHalf(byte / 255));

function compositeShelf(pixels, width, height, shelf, profile) {
  const { shelfWidth, shelfHeight, shelfLeft } = profile;
  for (let y = 0; y < shelfHeight; y++) {
    const row = ((height - shelfHeight + y) * width + shelfLeft) * 4;
    for (let x = 0; x < shelfWidth; x++) {
      const source = (y * shelfWidth + x) * 4;
      const alpha = shelf[source + 3];
      if (alpha === 0) continue;
      const inverse = roundToHalf(1 - unorm[alpha]);
      const target = row + x * 4;
      for (let channel = 0; channel < 3; channel++) {
        pixels[target + channel] = roundToHalf(
          unorm[shelf[source + channel]] + unorm[pixels[target + channel]] * inverse,
        ) * 255;
      }
    }
  }
}

export function paintDockGlass(pixels, width, height, bounds = { left: 38, width: CAPTURED_SHELF_WIDTH }) {
  if (bounds.width === 0) return;
  if (!Number.isInteger(bounds.left) || !Number.isInteger(bounds.width) || bounds.left < 38 ||
    bounds.width < DOCK_SHELF_MIN_WIDTH || bounds.left + bounds.width > 1432) {
    throw new Error("The Dock shelf must fit within the captured display layout.");
  }
  const base = prepareDockBackdropLevelZero(pixels, width, height, bounds);
  const scale = width / 1470;
  const start = ((height - 46 * scale) * width) * 4;
  for (let alpha = start + 3; alpha < pixels.length; alpha += 4) {
    if (pixels[alpha] !== 255) throw new Error("Use a PNG frame with an opaque background under the Dock.");
  }
  const mip = prepareDockBackdropLevelOne(base);
  const profile = profiles[scale - 1];
  const { shelfWidth, shelfHeight } = profile;
  const shelf = new Uint8ClampedArray(shelfWidth * shelfHeight * 4);
  const fit = (draw) => fitDraw(draw, bounds, scale, base.width);
  const highlights = profile.highlights.map(fit);
  const factories = new Map([
    [highlights[0].shader, createCornerShader],
    [highlights[1].shader, createEdgeShader],
  ]);
  // Core Animation composites the complete shelf through an offscreen texture.
  drawBackground(shelf, shelfWidth, shelfHeight, profile.background.map(fit), base, createGlassShader, createBackdropSampler(base, mip));
  drawHighlights(shelf, shelfWidth, shelfHeight, highlights, createHighlightGeometry, factories);
  compositeShelf(pixels, width, height, shelf, profile);
}
