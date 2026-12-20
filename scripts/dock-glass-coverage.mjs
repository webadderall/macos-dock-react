export { drawBackground, drawHighlights } from "../src/dockGlass/raster.mjs";

const background = "glass_background_sdf_cr_lph";

function readDraws(trace, selects, count, useLastFrame = false) {
  const draws = [];
  let current, indices;
  for (const line of trace.split("\n")) {
    const indexLine = /^indices (\w+) type=3 base=(-?\d+) values=([\d,]+)$/.exec(line);
    if (indexLine && selects(indexLine[1])) {
      indices = indexLine[3].split(",").map((value) => Number(value) + Number(indexLine[2]));
    }
    const drawLine = /^draw (\w+) start=(\d+) count=(\d+)$/.exec(line);
    if (drawLine) {
      const [, shader, start, length] = drawLine;
      current = undefined;
      if (!selects(shader)) continue;
      current = {
        shader,
        index: indices ?? Array.from({ length: Number(length) }, (_, i) => Number(start) + i),
        bindings: new Map(),
      };
      indices = undefined;
      draws.push(current);
      if (!useLastFrame && draws.length > count) break;
    } else if (current && line.startsWith("binding ")) {
      const match = /^binding (\w+) length=(\d+) value=([a-f\d]+)$/.exec(line);
      if (match && !current.bindings.has(match[1])) {
        const bytes = Uint8Array.from(match[3].match(/../g), (byte) => Number.parseInt(byte, 16));
        current.bindings.set(match[1], new DataView(bytes.buffer));
      }
    }
  }
  if (draws.length < count) throw new Error("The Dock glass trace is incomplete.");
  return useLastFrame ? draws.slice(-count) : draws.slice(0, count);
}

export const readBackgroundDraws = (trace) => readDraws(trace, (shader) => shader === background, 3);
export function readHighlightDraws(trace) {
  // Core Animation can omit the straight highlight on its first draw.
  const draws = readDraws(trace, (shader) => shader.startsWith("TdkfBvcm"), 2, true);
  if (!draws[0].shader.endsWith("_Iscd") || !draws[1].shader.endsWith("_Irsd")) {
    throw new Error("The final Dock frame lacks both highlight draws.");
  }
  return draws;
}
