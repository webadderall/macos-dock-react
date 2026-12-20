import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { DOCK_SHELF_HEIGHT, DOCK_SHELF_RADIUS, DOCK_TILE_SIZE, layoutDock, type DockLayoutItem } from "./dockLayout.js";
import { dockMagnification, magnifyDockTile, warpDockCoordinate } from "./dockMagnification";
import { useDockMagnification } from "./useDockMagnification";
import { bounceHeight } from "./dockBounce";
import { DockGlass } from "./DockGlass";
import { DockPanel } from "./DockPanel";
import { useDockReveal } from "./useDockReveal";
import dockStyles from "./MacDock.css?inline";

export type { DockItemKind } from "./dockLayout.js";

export type DockAction = { id: string; label: string; icon?: string; onActivate: () => void };

export type DockItem = DockLayoutItem & {
  label?: string;
  icon?: string;
  running?: boolean;
  attention?: boolean;
  launching?: boolean;
  stack?: readonly DockAction[];
  actions?: readonly DockAction[];
  badge?: string | number;
  onActivate?: () => void;
};

export type DockSettings = {
  tileSize?: number;
  magnification?: boolean;
  largeSize?: number;
  orientation?: "bottom";
  autohide?: boolean;
  autohideDelayMs?: number;
  autohideTimeModifier?: number;
};

export type MacDockProps = {
  items: readonly DockItem[];
  settings?: DockSettings;
  className?: string;
  style?: CSSProperties;
  fixed?: boolean;
  visible?: boolean;
  backdrop?: string;
  onReorder?: (from: string, to: string) => void;
  onActivate?: (item: DockItem) => void;
};

function itemButtonLabel(item: DockItem) {
  return item.label ?? item.id;
}

function DockIcon({ item }: { item: DockItem }) {
  if (item.icon) {
    return <img className="mac-dock__icon-image" src={item.icon} alt="" draggable={false} />;
  }

  if (item.kind === "trash") {
    return <span className="mac-dock__fallback-icon mac-dock__fallback-icon--trash" aria-hidden="true" />;
  }

  if (item.kind === "folder") {
    return <span className="mac-dock__fallback-icon mac-dock__fallback-icon--folder" aria-hidden="true" />;
  }

  return <span className="mac-dock__fallback-icon mac-dock__fallback-icon--app" aria-hidden="true" />;
}

type Panel = { id: string; anchor: HTMLElement; stack: boolean };

function DockTile({ item, style, onActivate, panel, setPanel, reorder }: {
  item: DockItem;
  style: CSSProperties;
  onActivate?: MacDockProps["onActivate"];
  panel?: Panel;
  setPanel: (panel?: Panel) => void;
  reorder?: MacDockProps["onReorder"];
}) {
  const content = useRef<HTMLSpanElement>(null);
  const label = itemButtonLabel(item);
  const description = [label, item.running ? "running" : "", item.attention ? "needs attention" : "", item.badge]
    .filter(part => part !== undefined && part !== "").join(", ");
  const expanded = panel?.id === item.id;
  const stack = !!item.stack?.length;
  const actionable = stack || !!item.onActivate || !!onActivate || !!item.actions?.length || !!reorder;
  useEffect(() => {
    const el = content.current;
    if (!el || !(item.attention || item.launching)) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let animation: Animation | undefined;
    const play = () => {
      animation?.cancel();
      if (reduce.matches) return;
      const attention = !!item.attention;
      const duration = attention ? 2000 : 700;
      // 0x100012118. Express size in percentages so magnifying a tile
      // changes the amplitude without restarting its bounce.
      const percent = attention ? 100 : 20;
      const offset = attention ? 1 : 4.4;
      const frames = Array.from({ length: duration / 2 + 1 }, (_, i) => {
        const y = bounceHeight(i * 2, attention);
        return { transform: `translateY(calc(${-percent * y}% - ${offset * y}px))` };
      });
      animation = el.animate(frames, { duration, iterations: Infinity });
    };
    play();
    reduce.addEventListener("change", play);
    return () => { animation?.cancel(); reduce.removeEventListener("change", play); };
  }, [item.attention, item.launching, actionable]);

  const children = <>
    <span ref={content} className="mac-dock__tile-content" aria-hidden="true">
      <DockIcon item={item} />
      {item.badge !== undefined && <span className="mac-dock__badge">{item.badge}</span>}
    </span>
    {item.running && <span className="mac-dock__running-dot" aria-hidden="true" />}
    <span className="mac-dock__tooltip" aria-hidden="true"><span>{label}</span></span>
  </>;
  if (!actionable) return <div className="mac-dock__tile" role="img" data-attention={item.attention || undefined} aria-label={description} style={style}>{children}</div>;
  return <button type="button" className="mac-dock__tile" style={style}
    aria-label={description} aria-busy={item.launching} data-attention={item.attention || undefined}
    data-id={item.id} aria-expanded={stack || item.actions?.length ? expanded : undefined}
    draggable={!!reorder}
    onDragStart={event => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-mac-dock", item.id);
    }}
    onDragOver={event => {
      if (reorder && event.dataTransfer.types.includes("application/x-mac-dock")) event.preventDefault();
    }}
    onDrop={event => {
      const from = event.dataTransfer.getData("application/x-mac-dock");
      if (from && from !== item.id) { event.preventDefault(); reorder?.(from, item.id); }
    }}
    onContextMenu={event => {
      if (!item.actions?.length) return;
      event.preventDefault();
      setPanel({ id: item.id, anchor: event.currentTarget, stack: false });
    }}
    onClick={event => {
      if (stack || (!onActivate && !item.onActivate && item.actions?.length)) {
        setPanel(expanded ? undefined : { id: item.id, anchor: event.currentTarget, stack });
      } else {
        setPanel();
        item.onActivate?.();
        onActivate?.(item);
      }
    }}>{children}</button>;
}

export function MacDock({
  items,
  settings,
  className = "",
  style,
  fixed = true,
  visible = true,
  backdrop,
  onReorder,
  onActivate,
}: MacDockProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(Infinity);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    setAvailable(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const [dragging, setDragging] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const selected = items.find(item => item.id === panel?.id);
  const actions = panel?.stack ? selected?.stack : selected?.actions;
  useEffect(() => {
    if (!visible || !actions?.length) setPanel(undefined);
  }, [visible, actions]);
  const preferred = settings?.tileSize ?? DOCK_TILE_SIZE;
  const requestedPeak = settings?.magnification ? (settings.largeSize ?? 64) : preferred;
  // Leave room for hover without shrinking the resting icons to satisfy
  // an arbitrarily large peak. Fit the remaining zoom to the actual margins.
  const { layout, largeSize, sidePadding } = useMemo(() => {
    const reserve = Math.min(requestedPeak, preferred * 1.5);
    const margin = Math.ceil(dockMagnification(preferred, reserve, 0, 1).amplitude);
    const layout = layoutDock(items, {
      tileSize: preferred, maxWidth: available - 2 * margin, minTileSize: 20,
    });
    const { tileSize, width } = layout;
    const room = Math.max(0, Math.floor((available - width) / 2));
    const perPoint = dockMagnification(tileSize, tileSize + 1, 0, 1).amplitude;
    const largeSize = requestedPeak > preferred
      ? Math.min(requestedPeak, tileSize + Math.floor(room / perPoint))
      : tileSize;
    const sidePadding = Math.ceil(dockMagnification(tileSize, largeSize, 0, 1).amplitude);
    return { layout, largeSize, sidePadding };
  }, [items, available, preferred, requestedPeak]);
  const wantsMagnification = largeSize > layout.tileSize;
  const { height } = layout;
  const auto = visible && !!settings?.autohide && layout.width > 0;
  const reveal = useDockReveal(auto, height, layout.tileSize, !!panel || dragging,
    settings?.autohideDelayMs, settings?.autohideTimeModifier);
  const magnifies = visible && !dragging && !reveal.hidden && wantsMagnification && layout.width > 0;
  const { lens, pointerEvents } = useDockMagnification(magnifies && !panel, layout.tileSize, largeSize);
  const peakSize = wantsMagnification ? largeSize : layout.tileSize;
  const headroom = Math.max(48, items.some(item => item.attention) ? peakSize : 0) + peakSize - layout.tileSize;
  const shelfLeft = lens ? warpDockCoordinate(0, lens) : 0;
  const shelfRight = lens ? warpDockCoordinate(layout.width, lens) : layout.width;
  const stageWidth = layout.width + 2 * sidePadding;
  const dividers = layout.entries.flatMap(({ item, frame }) => item.kind === "separator"
    ? [{ ...frame, x: (lens ? warpDockCoordinate(frame.x, lens) : frame.x) - shelfLeft }]
    : []);

  return (
    <div
      className={["mac-dock", fixed && "mac-dock--fixed", className].filter(Boolean).join(" ")}
      style={style}
      hidden={!visible}
      data-panel={!!panel || undefined}
      data-hidden={reveal.hidden || undefined}
      onDragStart={() => setDragging(true)}
      onDragEnd={event => {
        setDragging(false);
        if (!event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) reveal.leave();
      }}
      onPointerLeave={reveal.leave}
      onFocusCapture={event => reveal.setFocused(event.target.matches(":focus-visible"))}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) reveal.setFocused(false); }}
      onKeyDown={event => {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button.mac-dock__tile"));
        const index = buttons.findIndex(button => button === event.target);
        if (index < 0) return;
        const targets: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: buttons.length - 1 };
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        const target = buttons[(targets[event.key] + buttons.length) % buttons.length];
        if (event.altKey && onReorder) onReorder(buttons[index].dataset.id!, target.dataset.id!);
        else target.focus();
      }}
      role="group"
      aria-label="Dock"
    >
      <style href="macos-dock-react" precedence="default">{dockStyles}</style>
      {visible && panel && selected && !!actions?.length && <DockPanel key={panel.id + panel.stack}
        anchor={panel.anchor} stack={panel.stack} actions={actions} label={itemButtonLabel(selected)}
        close={() => setPanel(undefined)} />}
      {auto && <div className="mac-dock__edge" aria-hidden="true"
        style={{ width: Math.min(layout.width, available) }}
        onPointerEnter={event => { if (reveal.hidden) reveal.arm(event.clientX); else reveal.enter(); }}
        onPointerMove={event => reveal.move(event.clientX, event.buttons)}
        onPointerDown={reveal.enter} onPointerLeave={reveal.cancel} />}
      <div ref={viewport} className="mac-dock__viewport" data-overflow={(stageWidth > available && !reveal.hidden) || undefined}>
        {layout.width > 0 && (
          <div ref={reveal.stage} className="mac-dock__stage" style={{ width: stageWidth, paddingTop: headroom }}>
            <div
              className="mac-dock__track"
              style={{ width: layout.width, height, marginInline: sidePadding }}
              onPointerOver={reveal.enter}
              {...pointerEvents}
            >
              <div
                className="mac-dock__shelf"
                aria-hidden="true"
                style={{ left: shelfLeft, width: shelfRight - shelfLeft, height, borderRadius: Math.min(DOCK_SHELF_RADIUS, height / 3) }}
              >
                {backdrop && height <= DOCK_SHELF_HEIGHT && <DockGlass source={backdrop} width={layout.width}
                  height={height} extent={shelfRight - shelfLeft} dividers={dividers} />}
              </div>
              {layout.entries.map(({ item, frame }) => {
                if (item.kind === "separator") {
                  const x = lens ? warpDockCoordinate(frame.x, lens) : frame.x;
                  return <span key={item.id} className="mac-dock__separator" aria-hidden="true"
                    style={{ left: x, top: frame.y, width: frame.width, height: frame.height }} />;
                }
                const tile = lens ? magnifyDockTile(frame.x, frame.y, frame.width, frame.height, lens) : frame;
                return <DockTile key={item.id} item={item} onActivate={onActivate}
                  panel={panel} setPanel={setPanel} reorder={onReorder}
                  style={{ left: tile.x - 1, top: tile.y - 7,
                    width: tile.width + 2, height: tile.height + 14, padding: "7px 1px" }} />;
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default MacDock;
