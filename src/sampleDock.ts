import type { DockItem } from "./MacDock";

// Original sample artwork keeps the demo independent of private app exports.
function icon(top: string, bottom: string, artwork: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 64 64">
    <linearGradient id="fill" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
    <rect x="6" y="7" width="52" height="52" rx="13" fill="#000" opacity=".2"/>
    <rect x="6" y="6" width="52" height="52" rx="13" fill="url(#fill)" stroke="#ffffff60"/>
    <g fill="white" stroke-linecap="round" stroke-linejoin="round">${artwork}</g>
  </svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export const sampleItems: DockItem[] = [
  ["Messages", "#74ef84", "#0bb944", '<path d="M32 15c-25 0-25 23-12 28l-3 7 10-4c31 6 32-31 5-31"/>'],
  ["Mail", "#229eff", "#0057dc", '<rect x="13" y="19" width="38" height="27" rx="4"/><path d="m14 21 18 14 18-14M15 44l12-12m22 12L37 32" stroke="#2688ec" fill="none" stroke-width="2"/>'],
  ["Music", "#ff687b", "#e81047", '<path d="M25 21l20-4v22a6 5 0 1 1-3-5V24l-14 3v16a6 5 0 1 1-3-5Z"/>'],
  ["Notes", "#fff", "#e9ebf0", '<path fill="#ffca24" d="M6 22v-3Q6 6 19 6h26q13 0 13 13v3Z"/><path stroke="#abb2bd" d="M14 30h36M14 38h36M14 46h25"/>'],
  ["Photos", "#fff", "#f0f2f5", ["#ffb100","#ff641c","#ff3766","#be45de","#546afa","#19c9ec","#51cf55","#c7de12"]
    .map((color, i) => `<ellipse cx="32" cy="21" rx="6" ry="11" transform="rotate(${45*i} 32 32)" fill="${color}" opacity=".88"/>`).join("")],
  ["Maps", "#66d3ac", "#058ea7", '<path d="M8 27l48 11M17 54l22-47" fill="none" stroke="#fff" stroke-width="5"/><circle cx="32" cy="32" r="16" fill="#1587ff" stroke="#fff" stroke-width="2"/><path d="M32 20l9 22-9-5-9 5Z"/>'],
  ["Books", "#ffb231", "#f45509", '<path d="M14 18q12-3 17 3v28q-5-6-17-3Zm36 0q-12-3-17 3v28q5-6 17-3Z"/>'],
  ["Terminal", "#444854", "#15161d", '<path d="m17 21 11 10-11 10m14 1h15" fill="none" stroke="white" stroke-width="3"/>'],
].map(([label, top, bottom, artwork], index) => ({
  id: label, kind: "app", label, icon: icon(top, bottom, artwork),
  running: index === 0 || index === 2, badge: index === 1 ? 3 : undefined,
}));
sampleItems.push({ id: "divider", kind: "separator" },
  { id: "downloads", label: "Downloads", kind: "folder" },
  { id: "trash", label: "Bin", kind: "trash" });
