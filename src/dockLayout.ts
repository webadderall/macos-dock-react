export const DOCK_TILE_SIZE = 31;
export const DOCK_SHELF_HEIGHT = 45;
export const DOCK_SHELF_RADIUS = 15;
export const DOCK_SHELF_MIN_WIDTH = 49;
export const CAPTURED_SHELF_WIDTH = 1394;

export type DockItemKind = "app" | "folder" | "trash" | "separator";
export type DockLayoutItem = { id: string; kind?: DockItemKind };
export type DockGlassBounds = { left: number; width: number };

export function layoutDock<T extends DockLayoutItem>(
  items: readonly T[],
  { tileSize: preferred = DOCK_TILE_SIZE, maxWidth = Infinity, minTileSize = 1, minHeight = 0 } = {},
) {
  // Keep a divider only where it separates two nonempty groups.
  const entries: T[] = [];
  let divider: T | undefined;
  let tileCount = 0;
  for (const item of items) {
    if (item.kind === "separator") {
      if (tileCount && !divider) divider = item;
      continue;
    }
    if (divider) entries.push(divider);
    divider = undefined;
    entries.push(item);
    tileCount++;
  }

  if (!tileCount) return { width: 0, height: 0, tileSize: preferred, entries: [] };

  // The captured app slots are 33 points. The first divider slot is one
  // point wider than the subsequent 14-point slots.
  const dividerWidth = 14;
  const tileGap = 2;
  const sidePadding = 12;
  const dividerCount = entries.length - tileCount;
  const fixedWidth = dividerCount * dividerWidth + Number(dividerCount > 0) + sidePadding;
  const fit = Math.floor((maxWidth - fixedWidth) / tileCount) - tileGap;
  const tileSize = Math.max(1, Math.min(preferred, Math.max(minTileSize, fit)));
  const contentWidth = fixedWidth + tileCount * (tileSize + tileGap);
  const width = Math.max(DOCK_SHELF_MIN_WIDTH, contentWidth);
  const height = Math.max(minHeight, tileSize + 14);
  let x = Math.floor((width - contentWidth + sidePadding) / 2);
  let hasDivider = false;
  const positioned = entries.map((item) => {
    const isDivider = item.kind === "separator";
    const frame = isDivider
      ? { x: x + 7, y: height - tileSize - 8, width: 1, height: tileSize + 2 }
      : { x: x + 1, y: height - tileSize - 7, width: tileSize, height: tileSize };
    x += isDivider ? dividerWidth + Number(!hasDivider) : tileSize + tileGap;
    hasDivider ||= isDivider;
    return { item, frame };
  });
  return { width, height, tileSize, entries: positioned };
}
