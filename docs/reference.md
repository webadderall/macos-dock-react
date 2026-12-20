# macOS Dock for React

A bottom Dock for React 19 with icon magnification, automatic hiding, app
badges, running indicators, launch and attention bounces, folder grids,
secondary-click actions and drag reordering. The reference is the 31-point
Dock on macOS 27.2 build 26B5091g. Its shelf measures 1394 × 45 points
with 41 icons and two dividers. Each 31-point icon has a 33 × 45 hit area.

## Run locally

Use Node 24 and npm. A fresh checkout shows sample artwork.

```sh
npm ci
npm run dev
npm test
npm run build
```

The portable tests build the package and exercise its React interactions,
layout, motion and glass. Five comparisons require local reference data or
Swift. Run `npm run test:native` on the reference Mac for the full suite.

## Use in another app

Run `npm run build:lib` followed by `npm pack` in this checkout. Install
the resulting tarball in a React 19.2 application. The library includes
TypeScript declarations and an inline glass worker. Hosts with a Content
Security Policy must allow blob workers for the shader path.

```tsx
import { MacDock, type DockItem } from "macos-dock-react";
import "macos-dock-react/style.css";

const items: DockItem[] = [
  { id: "editor", label: "Editor", icon: "/editor.png", running: true },
  { id: "mail", label: "Mail", icon: "/mail.png", badge: 2 },
  { id: "divider", kind: "separator" },
  { id: "bin", kind: "trash", label: "Bin", icon: "/bin.png" },
];

export function Desktop({ activate }: { activate: (id: string) => void }) {
  return <MacDock items={items} onActivate={item => activate(item.id)}
    settings={{ tileSize: 31, magnification: true, largeSize: 64, autohide: true }} />;
}
```

## Optional local Dock export

On a Mac with Accessibility access, run `npm run export:dock` and reload
the demo. The exporter reads app order, icons, configuration, running
state and badges without changing system settings. The page displays that
snapshot until the next export. Keep generated JSON, artwork and native
archives local. The demo build copies public files, including any local
exports, into `dist`. The library build excludes the public directory.

## Interactive bottom Dock

Enable automatic hiding to reveal the Dock at the bottom edge of the
component. With fixed positioning this is the viewport edge. The preview
starts visible with magnification enabled. Narrow windows limit the peak size
to keep the resting icons legible and centered. It uses exported timing
preferences when present. Keyboard focus reveals immediately. Move with
Left, Right, Home and End. Option plus an arrow reorders icons when the host
provides `onReorder(fromId, toId)`. Dragging invokes the same callback.

Supply `stack` or `actions` on an item as arrays of
`{ id, label, icon?, onActivate }` for a folder grid or secondary-click menu.
Escape dismisses the panel. The demo uses sample frames in Downloads and
simulates activation. A host application owns file access, app launching,
running state, notifications and persistence. Set `launching` or `attention`
on a tile for the corresponding bounce. Clear the flag when the event ends.

The arm64e reference is macOS 27.2 build 26B5091g. The mouse handler at
0x1000a9bd4 reads a default delay of 0.15 seconds. The movement checks at
0x1000ab8fc use thresholds of 2 and 5 points. The browser maps these to
horizontal pointer movement and button state. The transition geometry was
measured for the 31-point bottom Dock. Other sizes extrapolate the insets.
The parabolas at 0x10002d8a4 and 0x10002d91c drive the launch and notification
animations. The web animation samples them at two-millisecond intervals.
Menus, stack expansion, labels and drag behavior are browser implementations.
The component does not control the system Dock or WindowServer.

The magnification preview port uses the installed Dock's start and stop
timing and sine-shaped tile warp. The preview uses a 64-point target when the exported size is too small. Pointer hover and touch press drive
the preview. `npm run test:magnification` compares its timing and warp against
the recovered ARM64 arithmetic.

## Native rendering reference

On macOS 27.2 build 26B5091g, the Dock binary's
`DockGlassMaterialLayerController` configures the floor using a layout and
environment object. Its imports include QuartzCore's `CABackdropLayer` and
`CASDFElementLayer` and SwiftUICore's material backdrop and filter types.
`DOCKTrashTile.render` references raster and layered Bin assets, including an SDF
for the empty state. The export preserves those asset bytes and the full/empty
preference. Selecting and compositing those layers still requires the native
material pipeline or a verified port of it.

`scripts/read-native-glass-shader.mjs` reads the compiled RenderBox shader from the
installed `default.metallib` and emits its LLVM IR. It accepts
`displacementMap_v1`, `glassBackground_v1`, or `glassForeground_v1` and uses
`llvm-dis` from PATH or from `DOCK_LLVM_DIS`. The shader functions consume
uniforms, textures, and sampler state configured by the native compositor.
The shader extraction does not recover the Dock's live values for those inputs.

On Apple silicon with macOS build 26B5091g, the native material probe resolves
the installed DesignLibrary Dock medium preset as text:

```sh
node scripts/read-native-dock-material.mjs light nonadaptive
node scripts/read-native-dock-material.mjs dark adaptive
```

The probe calls the native provider in a separate process and reads the resolved
layer order, filter parameters, signed-distance-field ranges and highlight
values. The arguments choose the appearance and adaptation branch. The probe
does not attach to the running Dock or capture its display, so its output
represents that isolated environment.

The installed Dock on this build exports a layer archive to
`/tmp/DockLayerDump*.caar` when you press Command–D inside the expanded
Downloads stack. Keep the archive local because it can include downloaded
file previews. Export just the shelf geometry, filter inputs, separator
metadata and app artwork with:

```sh
npm run export:dock
python3 scripts/export-dock-layers.py .native-dock/your-capture.caar
npm run dev
```

The **Dock frame compositor** adds the glass, both dividers and 41 archived
tile images to full-display sRGB PNGs at 1470 × 956 or 2940 × 1912. It runs
the glass shader in a browser worker and composites the result in Canvas 2D.
The component and its exported `composeDockFrame` function use the archived
layout and artwork. The Swift tools are for offline export and testing.

Use **Choose Dock icons** to remove or restore archived icons in the preview.
The compositor rerenders the current frame when the selection changes. Both
surfaces reposition dividers and drop them when an adjacent group is empty.

Pass an ordered array of items with stable IDs to use the live component in
React. A divider uses `kind: "separator"`. Pass the same items to
`DockFrameComposer` to resize the glass in exported frames. Provide an icon URL
for every item that should appear in the PNG.

```tsx
import { MacDock } from "./src/MacDock";

<MacDock fixed={false} items={items} onActivate={(item) => openApp(item.id)} />
```

For a stationary backdrop pass a same-origin image URL as `backdrop` and
display the same opaque 1470 × 956 or 2940 × 1912 image behind the component
at 1470 CSS pixels wide, centered and bottom aligned. A worker renders the
45-point shelf using the traced glass shaders. The component preserves the corner widths during magnification and scales the
texture vertically for smaller tiles. Arbitrary DOM content and larger shelves
use a translucent CSS backdrop, which also appears during the first render. For PNGs,
the JavaScript glass renderer resizes the original shelf mesh and samples the
uploaded frame. The 0.1% native comparison applies to the captured shelf size.

The **Glass reference** section opens with the same synthetic backdrop before
and after the offline native shelf render. Select **Sample with native glass**
to compose the archived tiles onto that static reference in the browser.

The browser has the captured tile geometry, the collapsed Downloads image
and the Bin foreground image. The Bin backdrop, running indicators, expanded
stack and individual tile effects remain separate from the shelf parity check.

```sh
npm run generate:sample-frames
npm run test:dock-frame
node --test scripts/dock-bounce.test.mjs
npm run test:dock-layout
npm run test:dock-glass-air
```

The parity tests require Swift, FFmpeg and the local archive on the captured
macOS build. The JavaScript shader test also requires Python 3 and `llvm-dis`
from LLVM 22. They check that at most 0.1% of the shelf's pixel count differs
from the native glass and divider render on each synthetic frame. The checks
also cover the native backdrop textures, straight highlights and solid colors.

The offline renderer runs the archived glass filter graph through Core
Animation and Metal. Its shader trace identifies the active
`glass_background_sdf_cr_lph` fragment and `sdf_filter_vert_lph` vertex
functions in QuartzCore. To obtain their LLVM IR or collect numeric render
bindings on a synthetic frame:

```sh
node scripts/read-native-glass-shader.mjs --quartzcore glass_background_sdf_cr_lph > .native-dock/glass.ll
swiftc -swift-version 6 scripts/render-native-dock-glass.swift -o .native-dock/render
clang -dynamiclib -fobjc-arc scripts/native-material/trace-metal.m \
  -framework Foundation -framework Metal -o .native-dock/trace.dylib
DYLD_INSERT_LIBRARIES="$PWD/.native-dock/trace.dylib" \
  .native-dock/render .native-dock/your-capture.caar \
  < public/sample-frames/color-bands-1470x956.png \
  > .native-dock/sample-native.png 2> .native-dock/sample-native.trace
```

The native trace contains shader names, blend states, vertex and uniform
bindings, and texture dimensions. Run the reference renderer with
`--glass-only` and set `DOCK_ARCHIVE_HIGHLIGHTS` to an existing local directory
to capture the highlight kernels. The shader reader accepts those archives
with `--library`. `scripts/lower-dock-glass-air.py` lowers the extracted
background, blur and linked highlight fragments to JavaScript.
`src/dockGlassBackdrop.ts` reproduces Core Animation's cropped and mirrored
base texture and its first mip level byte for byte on the synthetic frames.
`src/dockGlass/render.mjs` runs the generated fragments and redraws the glass
from each input. To regenerate the browser shader modules and profile, capture
the full shelf trace at both frame sizes, including the dividers. Pass the two
traces and the directory containing the highlight archives to the exporter.

```sh
node scripts/export-dock-glass.mjs .native-dock/1x.trace .native-dock/2x.trace .native-dock
```
