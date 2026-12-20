import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { blendDockDivider, type Bounds } from "./dockFrame";
import { renderGlassInWorker } from "./dockGlass/renderInWorker";
import { CAPTURED_SHELF_WIDTH, DOCK_SHELF_HEIGHT } from "./dockLayout";

type Shelf = { source: string; scale: number; canvas: HTMLCanvasElement };

async function renderShelf(source: string, width: number, signal: AbortSignal): Promise<Shelf> {
  const image = new Image();
  image.src = source;
  await image.decode();
  signal.throwIfAborted();
  const scale = image.naturalWidth / 1470;
  if ((scale !== 1 && scale !== 2) || image.naturalHeight !== 956 * scale)
    throw new Error("Dock glass requires a 1470 × 956 or 2940 × 1912 backdrop.");
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const left = Math.floor((1470 - width) / 2);
  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = await renderGlassInWorker(frame, signal, { left, width });
  signal.throwIfAborted();
  canvas.width = width * scale;
  canvas.height = DOCK_SHELF_HEIGHT * scale;
  context.putImageData(pixels, -left * scale, canvas.height - pixels.height);
  return { source, scale, canvas };
}

// Keep both corner profiles intact during magnification. The central strip
// follows the expanding shelf without running the shader on every mouse move.
function paint(canvas: HTMLCanvasElement, shelf: Shelf, extent: number, shelfHeight: number, dividers: Bounds[]) {
  const { canvas: texture, scale } = shelf;
  const width = Math.round(extent * scale);
  const height = shelfHeight * scale;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const corner = 22 * scale;
  ctx.drawImage(texture, 0, 0, corner, texture.height, 0, 0, corner, height);
  ctx.drawImage(texture, corner, 0, texture.width - 2 * corner, texture.height,
    corner, 0, width - 2 * corner, height);
  ctx.drawImage(texture, texture.width - corner, 0, corner, texture.height, width - corner, 0, corner, height);
  // Archived plusD material, 198/255 in each channel.
  const gray = 198 / 255;
  for (const frame of dividers) {
    const x = Math.round(frame.x * scale);
    const y = Math.round(frame.y * scale);
    const column = ctx.getImageData(x, y, scale, frame.height * scale);
    const rect = { x: 0, y: 0, width: column.width, height: column.height };
    blendDockDivider(column.data, column.width, column.height, {
      frame, color: { r: gray, g: gray, b: gray, a: 1 }, compositingFilter: "plusD",
    }, rect);
    ctx.putImageData(column, x, y);
  }
}

export function DockGlass({ source, width, height, extent, dividers }: {
  source: string; width: number; height: number; extent: number; dividers: Bounds[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shelf, setShelf] = useState<Shelf>();
  useEffect(() => {
    if (width > CAPTURED_SHELF_WIDTH || !Number.isInteger(width)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = requestAnimationFrame(() => {
      renderShelf(source, width, signal).then(result => {
        if (!signal.aborted) setShelf(result);
      }).catch(error => {
        if (!signal.aborted) console.warn("Using CSS Dock glass", error);
      });
    });
    return () => { cancelAnimationFrame(timer); controller.abort(); };
  }, [source, width]);
  // Keep the most recent texture through resizes of the same backdrop.
  const ready = shelf?.source === source;
  useLayoutEffect(() => {
    if (ready && canvas.current) paint(canvas.current, shelf, extent, height, dividers);
  }, [shelf, ready, extent, height, dividers]);
  return <canvas ref={canvas} hidden={!ready} />;
}
