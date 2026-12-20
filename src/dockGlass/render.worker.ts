import { paintDockGlass } from "./render.mjs";
import type { DockGlassBounds } from "../dockLayout";

self.addEventListener("message", (event: MessageEvent<{
  pixels: Uint8ClampedArray<ArrayBuffer>; width: number; height: number; bounds?: DockGlassBounds;
}>) => {
  const { pixels, width, height, bounds } = event.data;
  try {
    paintDockGlass(pixels, width, height, bounds);
    self.postMessage({ pixels }, { transfer: [pixels.buffer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "The Dock glass could not be rendered." });
  }
});
