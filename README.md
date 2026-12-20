![The React Dock magnifying icons under the pointer and bouncing Music](https://raw.githubusercontent.com/webadderall/macos-dock-react/main/docs/dock.gif)

# macOS Dock for React

A macOS-style Dock for web apps. Icons grow under the pointer, neighboring icons slide aside, and the glass shelf expands with them. Use it as an app launcher, a workspace switcher, or an interactive desktop mockup.

The Dock handles layout, animation, keyboard navigation, and menus. Your app supplies the icons and decides what happens when someone activates or reorders an item.

## Install

Requires React and React DOM 19.2 or later in the 19.x series.

```sh
npm install macos-dock-react
```

TypeScript declarations and styles are included. No separate CSS import is required. To install the current GitHub version directly, run `npm install git+https://github.com/webadderall/macos-dock-react.git`.

## Quick start

Put your icons in `public/icons` or replace the URLs below. Both default and named imports are supported.

```tsx
import MacDock, { type DockItem } from "macos-dock-react";

const items: DockItem[] = [
  { id: "home", label: "Home", icon: "/icons/home.png", running: true },
  { id: "mail", label: "Mail", icon: "/icons/mail.png", badge: 3 },
  { id: "divider", kind: "separator" },
  { id: "bin", label: "Bin", kind: "trash", icon: "/icons/bin.png" },
];

export default function Launcher() {
  return (
    <MacDock
      items={items}
      settings={{ magnification: true, largeSize: 64 }}
      onActivate={item => { window.location.hash = item.id; }}
    />
  );
}
```

By default, the Dock sits at the bottom of the viewport. Set `fixed={false}` to place it inside a container.

## Props

| Prop | Default | Purpose |
| --- | --- | --- |
| `items` | Required | Ordered tiles with stable, unique IDs |
| `settings` | See below | Icon size, magnification, and automatic hiding |
| `onActivate(item)` | — | Handle a click, Enter, or Space |
| `onReorder(fromId, toId)` | — | Enable reordering and update the item order in your state |
| `fixed` | `true` | Pin the Dock to the viewport |
| `visible` | `true` | Show or hide the entire component |
| `backdrop` | — | Use a fixed wallpaper for the glass renderer |
| `className`, `style` | — | Style the outer container |

### Size and motion

`settings.tileSize` defaults to 31 pixels. Set `magnification: true` to enlarge icons on hover, up to `largeSize` (64 by default). Narrow containers reduce the peak size to keep the Dock in view.

Set `autohide: true` to reveal the Dock at its bottom edge. The default pointer delay is 150 ms. Override it with `autohideDelayMs`. Keyboard focus reveals the Dock immediately.

### Items and controls

- Use `running` for the indicator dot and `badge` for a count or short label.
- Set `launching` or `attention` to start a bounce. Clear the flag to stop it.
- Use `kind: "separator"` between groups. Empty groups collapse automatically.
- Supply `actions` for a context menu or `stack` for a folder grid. Each entry takes an `id`, `label`, optional `icon`, and `onActivate` callback.
- Navigate with Left, Right, Home, and End. Press Escape to close a panel. When reordering is enabled, drag an icon or hold Option/Alt and press an arrow key.

### Glass

The default shelf blurs page content with CSS. For the shader-rendered glass shown in the demo, pass the same wallpaper URL to `backdrop` and your container background. Use an opaque, same-origin 1470 × 956 or 2940 × 1912 image, displayed at 1470 CSS pixels wide and aligned bottom center. A worker renders the glass while the Dock remains interactive.

## Development

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm test` | Run portable layout, motion, glass, and React tests |
| `npm run build:lib` | Build the importable package in `lib/` |
| `npm run build` | Build the demo in `dist/` |
| `npm run export:dock` | Read a local Dock snapshot on macOS with Accessibility access |
| `npm run test:native` | Compare against the local reference archive on macOS build 26B5091g |

The demo artwork is separate from the library. Local Dock exports stay out of Git, but the demo build copies files from `public/` into `dist/`. Check that directory before sharing a build.
