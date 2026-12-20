import GlassWorker from "./render.worker?worker&inline";
import type { DockGlassBounds } from "../dockLayout";

type RenderResult = { pixels: Uint8ClampedArray<ArrayBuffer> } | { error: string };

export async function renderGlassInWorker(
  frame: ImageData, signal?: AbortSignal, bounds?: DockGlassBounds,
): Promise<ImageData> {
  signal?.throwIfAborted();
  const { width, height } = frame;
  const worker = new GlassWorker();
  let abort: (() => void) | undefined;
  try {
    const pixels = await new Promise<Uint8ClampedArray<ArrayBuffer>>((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<RenderResult>) => {
        if ("error" in data) reject(new Error(data.error));
        else resolve(data.pixels);
      };
      worker.onerror = () => reject(new Error("The browser could not run the Dock glass renderer."));
      worker.onmessageerror = () => reject(new Error("The browser could not read the rendered Dock glass."));
      worker.postMessage({ pixels: frame.data, width: frame.width, height: frame.height, bounds }, [frame.data.buffer]);
    });
    return new ImageData(pixels, width, height, { colorSpace: "srgb" });
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    worker.terminate();
  }
}
