import { sampleBackdrop, sampleItems } from "./sampleDock";
import { useEffect, useState } from "react";
import type { Bounds, DockDivider, DockFrameLayout } from "./dockFrame";
import { MacDock, type DockItem } from "./MacDock";

export type DockLayerExport = {
  source: "macOS Dock layer archive";
  macOSBuild: string;
  itemOrder: { id: string; label: string | null; kind: string }[];
  tiles: { id: string; icon: string; frame: Bounds }[];
  frameLayout?: DockFrameLayout;
  separators: DockDivider[];
};

export type DockSnapshot = {
  source: "macOS Dock accessibility";
  macOSBuild?: string;
  settings: {
    tileSize?: number;
    showProcessIndicators?: boolean;
    largeSize?: number;
    autohide?: boolean;
    autohideTimeModifier?: number;
    autohideDelay?: number;
    magnification?: boolean;
    orientation?: string;
  };
  hitBounds: Bounds;
  items: {
    id: string;
    kind: "app" | "folder" | "trash" | "separator" | "other";
    label?: string;
    icon?: string;
    running?: boolean;
    badge?: string;
    hitBounds: Bounds;
  }[];
};

export function dockItemsFromSnapshot(snapshot: DockSnapshot, layers?: DockLayerExport): DockItem[] {
  const images = new Map(layers?.tiles.map((tile) => [tile.id, tile.icon]));
  return snapshot.items.map((item) => {
    const icon = images.get(item.id) ?? item.icon;
    return {
      id: item.id,
      label: item.label,
      kind: item.kind === "other" ? "app" : item.kind,
      icon: icon ? import.meta.env.BASE_URL + icon.slice(1) : undefined,
      running: snapshot.settings.showProcessIndicators !== false && item.running,
      badge: item.badge,
    };
  });
}

export function NativeDockSnapshot({
  snapshot,
  items = sampleItems,
  backdrop = sampleBackdrop,
}: {
  snapshot?: DockSnapshot;
  backdrop?: string;
  items?: readonly DockItem[];
}) {
  const settings = snapshot?.settings ?? { magnification: true };
  const [auto, setAuto] = useState(false);
  const [magnification, setMagnification] = useState(true);
  const [order, setOrder] = useState<string[]>([]);
  const [launching, setLaunching] = useState("");
  const [message, setMessage] = useState("");
  const tileSize = settings.tileSize ?? 31;
  const largeSize = (settings.largeSize ?? 0) > tileSize ? settings.largeSize : 64;

  useEffect(() => {
    if (!launching) return;
    const timer = window.setTimeout(() => setLaunching(""), 700);
    return () => window.clearTimeout(timer);
  }, [launching]);

  function activate(item: DockItem) {
    setMessage(item.label ?? item.id);
    if (!item.running && item.kind === "app") setLaunching(item.id);
  }

  const tiles = items.map(item => ({
    ...item,
    launching: item.id === launching,
    actions: [{ id: "open", label: "Open", onActivate: () => activate(item) },
      { id: "reset", label: "Restore icon order", onActivate: () => setOrder([]) }],
  }));
  if (order.length) {
    const positions = new Map(order.map((id, index) => [id, index]));
    tiles.sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity));
  }

  return (
    <figure className="dock-preview">
      <div className="dock-desktop" style={{ backgroundImage: `url("${backdrop}")` }}>
        <MacDock fixed={false} items={tiles} backdrop={backdrop} onActivate={activate}
          onReorder={(from, to) => {
            const ids = order.length ? [...order] : (snapshot?.items ?? items).map(tile => tile.id);
            const index = ids.indexOf(from);
            const target = ids.indexOf(to);
            if (index < 0 || target < 0) return;
            ids.splice(index, 1);
            ids.splice(target, 0, from);
            setOrder(ids);
          }}
          settings={{ tileSize, largeSize, magnification, autohide: auto,
            autohideTimeModifier: settings.autohideTimeModifier,
            autohideDelayMs: settings.autohideDelay === undefined ? undefined : settings.autohideDelay * 1000 }} />
      </div>
      <figcaption>
        {snapshot ? <h2>Local snapshot</h2> : <h1>macOS Dock for React</h1>}
        <p>{auto ? "Move to the bottom edge of the preview to show the Dock." :
          "Hover to magnify. Click to bounce. Drag to reorder."}</p>
        <label><input type="checkbox" checked={magnification} onChange={event => setMagnification(event.target.checked)} />
          Magnification</label>
        <label><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} />
          Auto-hide</label>
      </figcaption>
      <small role="status">{message ? `Preview · ${message}` : "Preview only. Apps and files stay closed."}</small>
    </figure>
  );
}
