export type Bounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DockFrameLayout = {
  displayWidth: number;
  displayHeight: number;
  shelfX: number;
  shelfY: number;
};

export type DockDivider = {
  frame: Bounds;
  color: { r: number; g: number; b: number; a: number };
  compositingFilter: string;
};

export function frameScale(width: number, height: number, layout: DockFrameLayout) {
  const scale = width / layout.displayWidth;
  if ((scale !== 1 && scale !== 2) || height !== layout.displayHeight * scale) {
    throw new Error(
      `Use a full-display PNG at ${layout.displayWidth} × ${layout.displayHeight} or ${2 * layout.displayWidth} × ${2 * layout.displayHeight}.`,
    );
  }
  return scale;
}

export async function readDockPngLayout(input: Blob, layout: DockFrameLayout) {
  const header = new DataView(await input.slice(0, 24).arrayBuffer());
  if (
    header.byteLength !== 24 ||
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  ) {
    throw new Error("Select a PNG frame.");
  }
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  return { width, height, scale: frameScale(width, height, layout) };
}

export function frameBounds(frame: Bounds, layout: DockFrameLayout, scale: number): Bounds {
  return {
    x: (layout.shelfX + frame.x) * scale,
    y: (layout.shelfY + frame.y) * scale,
    width: frame.width * scale,
    height: frame.height * scale,
  };
}

// QuartzCore's Bpld pass reduces each opaque destination channel by the
// complement of the divider's source color in the 8-bit target.
export function blendDockDivider(
  pixels: Uint8ClampedArray, width: number, height: number, divider: DockDivider, rect: Bounds,
) {
  const { color, compositingFilter } = divider;
  if (compositingFilter !== "plusD" || color.a !== 1) {
    throw new Error("This divider requires a different native compositing pass.");
  }
  const { x, y } = rect;
  const right = x + rect.width;
  const bottom = y + rect.height;
  const red = 255 - Math.round(color.r * 255);
  const green = 255 - Math.round(color.g * 255);
  const blue = 255 - Math.round(color.b * 255);
  for (let row = Math.max(y, 0); row < Math.min(height, bottom); row++) {
    for (let column = Math.max(x, 0); column < Math.min(width, right); column++) {
      const offset = 4 * (row * width + column);
      if (pixels[offset + 3] !== 255) throw new Error("The Dock compositor requires an opaque frame.");
      pixels[offset] = Math.max(0, pixels[offset] - red);
      pixels[offset + 1] = Math.max(0, pixels[offset + 1] - green);
      pixels[offset + 2] = Math.max(0, pixels[offset + 2] - blue);
    }
  }
}
