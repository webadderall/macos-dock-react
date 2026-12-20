import { useEffect, useRef, useState, type FormEvent } from "react";
import { blendDockDivider, frameBounds, readDockPngLayout } from "./dockFrame";
import { renderGlassInWorker } from "./dockGlass/renderInWorker";
import type { DockLayerExport } from "./NativeDockSnapshot";
import type { DockItem } from "./MacDock";
import { CAPTURED_SHELF_WIDTH, DOCK_SHELF_HEIGHT, layoutDock } from "./dockLayout";

const samples = [
  {
    name: "Color bands · 1470 × 956",
    file: "color-bands-1470x956.png",
    includesGlassAndDividers: false,
  },
  {
    name: "Sample with native glass · 1470 × 956",
    file: "native-glass-color-bands-1470x956.png",
    includesGlassAndDividers: true,
  },
  {
    name: "Checkerboard · 2940 × 1912",
    file: "checkerboard-2940x1912.png",
    includesGlassAndDividers: false,
  },
];
const base = import.meta.env.BASE_URL;

function loadTile(path: string) {
  const image = new Image();
  image.src = path;
  return image.decode().then(() => image);
}

export async function composeDockFrame(
  canvas: HTMLCanvasElement,
  input: Blob,
  layers: DockLayerExport,
  signal?: AbortSignal,
  includesGlassAndDividers = false,
  items?: readonly DockItem[],
) {
  const captured = layers.frameLayout;
  if (!captured) throw new Error("This archive has no verified full-display layout.");
  const custom = items === undefined ? undefined : layoutDock(items, {
    maxWidth: CAPTURED_SHELF_WIDTH, minHeight: DOCK_SHELF_HEIGHT,
  });
  if (custom && custom.width > CAPTURED_SHELF_WIDTH) {
    throw new Error("The icon list is too long to fit on this recording frame.");
  }
  const layout = custom
    ? { ...captured, shelfX: Math.floor((captured.displayWidth - custom.width) / 2) }
    : captured;
  const dividerMaterial = layers.separators[0];
  const separators = custom
    ? custom.entries.flatMap(({ item, frame }) => item.kind === "separator" && dividerMaterial ? [{ ...dividerMaterial, frame }] : [])
    : layers.separators;
  const tiles = custom
    ? custom.entries.flatMap(({ item, frame }) => item.kind !== "separator" && item.icon ? [{ icon: item.icon, frame }] : [])
    : layers.tiles.map((tile) => ({ ...tile, icon: base + tile.icon.slice(1) }));
  const { width: inputWidth, height: inputHeight, scale } = await readDockPngLayout(input, layout);
  signal?.throwIfAborted();
  const frame = await createImageBitmap(input);
  try {
    if (frame.width !== inputWidth || frame.height !== inputHeight) {
      throw new Error("The decoded frame dimensions differ from the PNG header.");
    }
    const images = await Promise.all(tiles.map((tile) => loadTile(tile.icon)));
    signal?.throwIfAborted();
    canvas.width = frame.width;
    canvas.height = frame.height;
    const context = canvas.getContext("2d", { colorSpace: "srgb" });
    if (!context) throw new Error("This browser could not create a Canvas 2D context.");
    context.drawImage(frame, 0, 0);
    if (!includesGlassAndDividers && custom?.width !== 0) {
      const hasGlassProfile = layers.macOSBuild === "26B5091g" &&
        captured.displayWidth === 1470 && captured.displayHeight === 956 &&
        captured.shelfX === 38 && captured.shelfY === 911;
      if (!hasGlassProfile) throw new Error("There is no glass profile for this Dock layout.");
      const background = context.getImageData(0, 0, frame.width, frame.height);
      const bounds = custom ? { left: layout.shelfX, width: custom.width } : undefined;
      const pixels = await renderGlassInWorker(background, signal, bounds);
      signal?.throwIfAborted();
      for (const divider of separators) {
        blendDockDivider(
          pixels.data, pixels.width, pixels.height, divider, frameBounds(divider.frame, layout, scale),
        );
      }
      context.putImageData(pixels, 0, 0);
    }
    for (const [index, tile] of tiles.entries()) {
      const { x, y, width, height } = frameBounds(tile.frame, layout, scale);
      context.drawImage(images[index], x, y, width, height);
    }
  } finally {
    frame.close();
  }
}

type Result =
  | { status: "idle" | "rendering" }
  | { status: "ready"; url: string }
  | { status: "failed"; message: string };

function sampleURL(file: string) {
  return `${base}sample-frames/${file}`;
}

export function DockFrameComposer({ layers, items }: { layers: DockLayerExport; items?: readonly DockItem[] }) {
  const [input, setInput] = useState<File>();
  const [result, setResult] = useState<Result>({ status: "idle" });
  const [request, setRequest] = useState<{ frame: File | (typeof samples)[number] }>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const archiveSelected = items === undefined || (items.length === layers.itemOrder.length &&
    items.every((item, index) => item.id === layers.itemOrder[index].id && item.kind === layers.itemOrder[index].kind));

  useEffect(() => {
    const target = canvas.current;
    if (!target || !request) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    const frame = !archiveSelected && "includesGlassAndDividers" in request.frame && request.frame.includesGlassAndDividers
      ? samples[0]
      : request.frame;
    setResult({ status: "rendering" });
    async function render(destination: HTMLCanvasElement) {
      try {
        let png: Blob;
        if (frame instanceof File) {
          png = frame;
        } else {
          const response = await fetch(sampleURL(frame.file), { signal });
          if (!response.ok) throw new Error("The sample frame is unavailable.");
          png = await response.blob();
        }
        const precomposed = "includesGlassAndDividers" in frame && frame.includesGlassAndDividers;
        await composeDockFrame(destination, png, layers, signal, precomposed, items);
        const output = await new Promise<Blob>((resolve, reject) => {
          destination.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error("The browser could not encode the frame."));
          }, "image/png");
        });
        if (signal.aborted) return;
        url = URL.createObjectURL(output);
        setResult({ status: "ready", url });
      } catch (error) {
        if (!signal.aborted) {
          setResult({
            status: "failed",
            message: error instanceof Error ? error.message : "The frame could not be composed.",
          });
        }
      }
    }
    void render(target);
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [request, layers, items, archiveSelected]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (input) setRequest({ frame: input });
  }

  const busy = result.status === "rendering";
  return (
    <section aria-labelledby="dock-frame-title">
      <h2 id="dock-frame-title">Dock frame compositor</h2>
      <p>Add the Dock to a full-display PNG at 1470 × 956 or 2940 × 1912.</p>
      <form onSubmit={submit}>
        <label>
          Full-display PNG{" "}
          <input
            type="file"
            accept="image/png"
            disabled={busy}
            onChange={(event) => setInput(event.currentTarget.files?.[0])}
          />
        </label>{" "}
        <button type="submit" disabled={!input || busy}>Compose frame</button>
      </form>
      <ul aria-label="Sample frames">
        {samples.filter((sample) => archiveSelected || !sample.includesGlassAndDividers).map((sample) => (
          <li key={sample.file}>
            <button type="button" disabled={busy} onClick={() => setRequest({ frame: sample })}>{sample.name}</button>{" "}
            <a href={sampleURL(sample.file)} download={sample.file} aria-label={`Download ${sample.name}`}>Download PNG</a>
          </li>
        ))}
      </ul>
      {busy && <p role="status">Compositing Dock layers…</p>}
      {result.status === "failed" && <p role="alert">{result.message}</p>}
      {result.status === "ready" && <p><a href={result.url} download="dock-frame.png">Download composed frame</a></p>}
      <canvas
        ref={canvas}
        className="dock-frame-result"
        aria-label="Composited Dock frame"
        hidden={result.status !== "ready"}
      />
    </section>
  );
}
