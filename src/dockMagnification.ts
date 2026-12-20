import type { AutohideTransition } from "./dockAutohide";

const f32 = Math.fround;
const dockPi = f32(Math.PI);

// The installed libsystem_m sinf uses these branches for the Dock's angle
// range. Keeping the polynomial avoids substituting a different libm curve.
function dockSine(angle: number) {
  const x = Math.abs(angle);
  if (x < 2 ** -12) return angle;
  if (x >= dockPi * 0.25) {
    const reduced = x - Math.PI * 0.5;
    const square = reduced * reduced;
    const upper = square * 0.0000243835673118386 - 0.0013886681647984319;
    const lower = square * 0.041666620357131375 - 0.4999999969447599;
    return f32(Math.sign(angle) * (square * (square * square * upper + lower) + 1));
  }
  const square = angle * angle;
  const cube = angle * square;
  const upper = square * -0.00019515283191485737 + 0.008332160761855575;
  const lower = cube * -0.16666654609548576 + angle;
  return f32(square * cube * upper + lower);
}

export type DockMagnification = {
  center: number;
  radius: number;
  amplitude: number;
};

// DockBar startFishing/stopFishing and the shared helper at 0x10005b580.
export function startMagnificationTransition(
  tileSize: number,
  largeSize: number,
  from: number,
  active: boolean,
  startMs: number,
): AutohideTransition {
  const currentFish = f32(f32(largeSize - tileSize) * from);
  const target = active ? largeSize : tileSize;
  const distance = Math.abs(f32(target - f32(tileSize + currentFish)));
  return {
    from,
    to: active ? 1 : 0,
    startMs,
    durationMs: Math.floor(Math.log(1 + distance * 0.5) * 42 + 1),
  };
}

// DockBar's layout at 0x1000119e4 uses a three-tile radius and calibrates
// the sines so that a centered tile reaches the configured large size.
export function dockMagnification(
  tileSize: number,
  largeSize: number,
  center: number,
  strength: number,
): DockMagnification {
  const radius = f32(3 * tileSize);
  const gain = largeSize > tileSize
    ? (f32(largeSize - tileSize) * 0.5) / Math.sin(tileSize * 0.5 * dockPi / (2 * radius))
    : 0;
  return { center: f32(center), radius, amplitude: f32(gain * strength) };
}

// Four copies of this horizontal warp are in the tile layout at 0x100011b44.
export function warpDockCoordinate(position: number, lens: DockMagnification) {
  const { center, radius, amplitude } = lens;
  const x = f32(position);
  const offset = f32(x - center);
  if (offset <= -radius) return f32(x - amplitude);
  if (offset >= radius) return f32(x + amplitude);
  const angle = f32(f32(f32(offset * dockPi) / radius) * 0.5);
  return f32(x + amplitude * dockSine(angle));
}

export function magnifyDockTile(left: number, top: number, width: number, height: number, lens: DockMagnification) {
  const start = warpDockCoordinate(left, lens);
  const end = warpDockCoordinate(f32(left + width), lens);
  const size = f32(end - start);
  const bottom = f32(top + height);
  // Tile's frame update at 0x1000122fc rounds origins and extents separately.
  return {
    x: Math.floor(start + 0.5),
    y: Math.floor(f32(bottom - size) + 0.5),
    width: Math.floor(size + 0.5),
    height: Math.floor(size + 0.5),
  };
}
