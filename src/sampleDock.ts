import type { DockItem } from "./MacDock";

// A clone needs no local Dock snapshot or app artwork.
export const sampleItems: DockItem[] = [
  ["Messages", "#50df6f", "#10b742", "M"],
  ["Mail", "#51c6ff", "#1561ef", "✉"],
  ["Music", "#ff687b", "#e81047", "♫"],
  ["Notes", "#ffd954", "#f18d02", "≡"],
  ["Photos", "#bc82f4", "#6930d4", "✿"],
  ["Maps", "#32d6c4", "#137499", "↗"],
  ["Terminal", "#52555e", "#131419", "›_"],
].map(([label, top, bottom, glyph], index) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <linearGradient id="fill" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
    <rect x="6" y="7" width="52" height="52" rx="13" fill="#000" opacity=".2"/>
    <rect x="6" y="6" width="52" height="52" rx="13" fill="url(#fill)" stroke="#ffffff60"/>
    <text x="32" y="42" text-anchor="middle" font-family="system-ui" font-weight="600" font-size="30" fill="white">${glyph}</text>
  </svg>`;
  return { id: label, kind: "app", label, icon: "data:image/svg+xml," + encodeURIComponent(svg),
    running: index === 0 || index === 2, badge: index === 1 ? 3 : undefined };
});
sampleItems.push({ id: "divider", kind: "separator" },
  { id: "downloads", label: "Downloads", kind: "folder" },
  { id: "trash", label: "Bin", kind: "trash" });
