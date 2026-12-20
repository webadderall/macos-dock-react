import { constantBuffer, createAirRuntime, discarded } from "./airRuntime.mjs";
import { roundToHalf } from "../dockGlassBackdrop.ts";

const vertexStride = 48;

function vertex(index, bindings, width, height) {
  const data = bindings.get("v1");
  const projection = bindings.get("v2");
  const fields = Array.from({ length: 8 }, (_, lane) => data.getFloat32(index * vertexStride + lane * 4, true));
  const [x, y, , w, sdfX, sdfY, sourceU, sourceV] = fields;
  const outputX = (x * projection.getFloat32(0, true) + w * projection.getFloat32(48, true) + 1) * width / 2;
  const outputY = (1 - y * projection.getFloat32(20, true) - w * projection.getFloat32(52, true)) * height / 2;
  return [outputX, outputY, sdfX, sdfY, sourceU, sourceV];
}

const edge = ([x0, y0], [x1, y1], x, y) => (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0);
const topLeft = ([x0, y0], [x1, y1]) => y1 < y0 || (y1 === y0 && x1 > x0);

function interpolation(a, b, c, area, x, y) {
  const w0 = edge(b, c, x, y) / area;
  const w1 = edge(c, a, x, y) / area;
  const w2 = 1 - w0 - w1;
  return [
    Math.fround(a[2] * w0 + b[2] * w1 + c[2] * w2),
    Math.fround(a[3] * w0 + b[3] * w1 + c[3] * w2),
    Math.fround(a[4] * w0 + b[4] * w1 + c[4] * w2),
    Math.fround(a[5] * w0 + b[5] * w1 + c[5] * w2),
  ];
}

function rasterize(width, height, draw, subpixelBits, fragment) {
  const { bindings, index } = draw;
  const snap = 2 ** subpixelBits;
  const vertices = new Map();
  for (const vertexIndex of new Set(index)) {
    const v = vertex(vertexIndex, bindings, width, height);
    v[0] = Math.round(v[0] * snap) / snap;
    v[1] = Math.round(v[1] * snap) / snap;
    vertices.set(vertexIndex, v);
  }
  for (let i = 0; i < index.length; i += 3) {
    let [a, b, c] = index.slice(i, i + 3).map((key) => vertices.get(key));
    let area = edge(a, b, c[0], c[1]);
    if (!area) continue;
    if (area < 0) {
      [b, c] = [c, b];
      area = -area;
    }
    const xStart = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5));
    const xEnd = Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const yStart = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5));
    const yEnd = Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    const include = [topLeft(a, b), topLeft(b, c), topLeft(c, a)];
    for (let y = yStart; y <= yEnd; y++) {
      for (let x = xStart; x <= xEnd; x++) {
        const sx = x + 0.5, sy = y + 0.5;
        const sides = [edge(a, b, sx, sy), edge(b, c, sx, sy), edge(c, a, sx, sy)];
        if (sides.some((value, side) => value < 0 || (value === 0 && !include[side]))) continue;
        const at = (u, v) => interpolation(a, b, c, area, u, v);
        fragment(x, y, at);
      }
    }
  }
}

function distanceDerivative(x, y, at, sdf) {
  const distance = (sx, sy) => sdf(at(sx, sy).slice(0, 2))[0];
  const xDelta = distance((x | 1) + 0.5, y + 0.5) - distance((x & ~1) + 0.5, y + 0.5);
  const yDelta = distance(x + 0.5, (y | 1) + 0.5) - distance(x + 0.5, (y & ~1) + 0.5);
  return Math.abs(xDelta) + Math.abs(yDelta);
}

export function drawBackground(frame, width, height, draws, texture, shaderFactory, sample, subpixelBits = 8) {
  let derivative = 0;
  const shader = shaderFactory(createAirRuntime({ sample, derivative: () => derivative }));
  for (const draw of draws) {
    const { bindings } = draw;
    const uniform = constantBuffer(bindings.get("f1"));
    const extended = constantBuffer(bindings.get("f9"));
    const edr = constantBuffer(bindings.get("f6"));
    const mode = uniform.view.getFloat32(8, true);
    rasterize(width, height, draw, subpixelBits, (x, y, at) => {
      const sx = x + 0.5, sy = y + 0.5;
      const [sdfX, sdfY, u, v] = at(sx, sy);
      if (mode >= 0) {
        const sdf = (point) => shader.computeSdf(point, mode, uniform, 0);
        derivative = roundToHalf(distanceDerivative(x, y, at, sdf));
      }
      try {
        const color = shader.glassBackground([sx, sy, 0, 1], [sdfX, sdfY], [u, v], texture, uniform, extended, edr);
        const dest = ((height - 1 - y) * width + x) * 4;
        const inverseAlpha = roundToHalf(1 - color[3]);
        for (let k = 0; k < 4; k++) {
          const destination = roundToHalf(frame[dest + k] / 255);
          // The UNORM attachment clamps the fragment before source-over.
          const source = Math.max(0, Math.min(1, color[k]));
          frame[dest + k] = roundToHalf(source + destination * inverseAlpha) * 255;
        }
      } catch (error) {
        if (error !== discarded) throw error;
      }
    });
  }
}

export function drawHighlights(frame, width, height, draws, shapeFactory, fragmentFactories, subpixelBits = 8) {
  let derivative = 0;
  const runtime = createAirRuntime({ derivative: () => derivative });
  const shape = shapeFactory(runtime);
  for (const draw of draws) {
    const uniforms = draw.bindings.get("f1");
    const buffer = constantBuffer(uniforms);
    const floats = (index) => Array.from({ length: 4 }, (_, lane) => uniforms.getFloat32(index + lane * 4, true));
    const shader = fragmentFactories.get(draw.shader)(runtime);
    const dimensions = floats(0), transform = floats(16), radius = floats(32);
    const sdf = draw.shader.endsWith("_Iscd")
      ? (point) => shape.uniformSupercircleImageSdf(point, dimensions, transform, radius)
      : (point) => shape.rectImageSdf(point, dimensions, transform);
    rasterize(width, height, draw, subpixelBits, (x, y, at) => {
      const index = ((height - 1 - y) * width + x) * 4;
      const input = Array.from(frame.subarray(index, index + 4), (channel) => roundToHalf(channel / 255));
      derivative = distanceDerivative(x, y, at, sdf);
      try {
        const position = [x + 0.5, y + 0.5, 0, 1];
        const uv = at(position[0], position[1]).slice(0, 2);
        const color = shader.fragment(position, uv, [0, 0, 0, 0], position, buffer, input);
        for (let k = 0; k < 4; k++) frame[index + k] = color[k] * 255;
      } catch (error) {
        if (error !== discarded) throw error;
      }
    });
  }
}
