import { useEffect, useMemo, useState } from "react";
import { DockFrameComposer } from "./DockFrameComposer";
import { DockGlassReference } from "./DockGlassReference";
import { dockItemsFromSnapshot, NativeDockSnapshot, type DockLayerExport, type DockSnapshot } from "./NativeDockSnapshot";

type State =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; snapshot: DockSnapshot; layers?: DockLayerExport };

async function loadLayers(snapshot: DockSnapshot, signal: AbortSignal) {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}dock-layers.json`, {
      cache: "no-store",
      signal,
    });
    if (!response.ok) return undefined;
    const layers: DockLayerExport = await response.json();
    if (
      layers.source === "macOS Dock layer archive" &&
      layers.macOSBuild === snapshot.macOSBuild &&
      layers.itemOrder.length === snapshot.items.length &&
      layers.itemOrder.every(({ id, label, kind }, index) => {
        const item = snapshot.items[index];
        return id === item.id && label === (item.label ?? null) && kind === item.kind;
      })
    ) {
      return layers;
    }
  } catch {
    return undefined;
  }
}

function DockWorkspace({ snapshot, layers }: { snapshot: DockSnapshot; layers?: DockLayerExport }) {
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const allItems = useMemo(() => dockItemsFromSnapshot(snapshot, layers), [snapshot, layers]);
  const items = useMemo(() => allItems.filter((item) => !removed.has(item.id)), [allItems, removed]);
  return (
    <>
      <NativeDockSnapshot snapshot={snapshot} layers={layers} items={items} />
      <details className="dock-editor">
        <summary>Choose Dock icons</summary>
        <button type="button" disabled={!removed.size} onClick={() => setRemoved(new Set())}>Restore icons</button>
        <ul className="dock-editor__icons">
          {allItems.filter((item) => item.kind !== "separator").map((item) => (
            <li key={item.id}>
              <label>
                <input type="checkbox" checked={!removed.has(item.id)} onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setRemoved((current) => {
                    const next = new Set(current);
                    if (checked) next.delete(item.id);
                    else next.add(item.id);
                    return next;
                  });
                }} />{" "}{item.label || item.id}
              </label>
            </li>
          ))}
        </ul>
      </details>
      {layers?.frameLayout && <details><summary>Export a frame</summary><DockFrameComposer layers={layers} items={items} /></details>}
    </>
  );
}

export default function App() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const request = new AbortController();
    async function loadSnapshot() {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}dock-state.json`, {
          cache: "no-store",
          signal: request.signal,
        });
        if (!response.ok) throw new Error("Dock export unavailable");
        const snapshot: DockSnapshot = await response.json();
        if (snapshot.source !== "macOS Dock accessibility" || !snapshot.items.length) {
          throw new Error("Current Dock export required");
        }
        const layers = await loadLayers(snapshot, request.signal);
        if (!request.signal.aborted) setState({ status: "ready", snapshot, layers });
      } catch {
        if (!request.signal.aborted) setState({ status: "failed" });
      }
    }
    void loadSnapshot();
    return () => request.abort();
  }, []);

  return (
    <main>
      {state.status === "loading" && <p role="status">Loading the native Dock export…</p>}
      {state.status === "failed" && (
        <>
          <NativeDockSnapshot />
          <p>Showing sample icons. To use your own Dock on macOS, run <code>npm run export:dock</code> and reload.</p>
        </>
      )}
      {state.status === "ready" && <DockWorkspace snapshot={state.snapshot} layers={state.layers} />}
      <details><summary>Glass reference</summary><DockGlassReference /></details>
    </main>
  );
}
