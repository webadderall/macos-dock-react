import type { DockItem } from "./MacDock";

const apps = [
  "Finder", "Safari", "Messages", "Mail", "Maps", "Photos", "FaceTime",
  "Reminders", "Notes", "Music", "Keynote", "Numbers", "Pages",
];

export const sampleItems: DockItem[] = [
  ...apps.map(label => ({
    id: label.toLowerCase(), kind: "app" as const, label, icon: `./demo-icons/${label}.png`,
  })),
  { id: "divider", kind: "separator" },
  { id: "bin", kind: "trash", label: "Bin", icon: "./demo-icons/Bin.png" },
];

export const sampleBackdrop = "./sample-frames/waves.png";
