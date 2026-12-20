type AutohideLayout = {
  tileSize: number;
  distanceTop: number;
  distanceBottom: number;
  currentFish: number;
  revealTarget: number;
  timeModifier: number;
};

export type AutohideTransition = {
  from: number;
  to: number;
  startMs: number;
  durationMs: number;
};

const f32 = Math.fround;

function tileExtent(layout: AutohideLayout) {
  return f32(f32(layout.distanceTop + layout.tileSize) + layout.distanceBottom);
}

// Dock 26B5091g arm64e, 0x100076d0c. The extra travel clears the display edge.
export function autohideTravel(layout: AutohideLayout) {
  return tileExtent(layout) + 10;
}

// DockBar startAutoShow and startAutoHide, 0x10005b6b4 and 0x10005b98c.
export function startAutohideTransition(
  layout: AutohideLayout,
  currentFraction: number,
  hide: boolean,
  startMs: number,
): AutohideTransition {
  const currentOffset = f32(autohideTravel(layout) * currentFraction);
  const animationExtent = f32(tileExtent(layout) + layout.currentFish);
  const difference = hide
    ? f32(currentOffset - animationExtent)
    : f32(layout.revealTarget - f32(animationExtent - currentOffset));
  const intervals = Math.floor(Math.log(1 + 0.5 * Math.abs(difference)) + 1);
  const autoHideSpeed = f32(f32(layout.timeModifier) * 60);
  return {
    from: currentFraction,
    to: hide ? 1 : 0,
    startMs,
    durationMs: f32(intervals * autoHideSpeed),
  };
}

// DockFloatAnimatedProperty interpolate: and its update helper, 0x10004e0ec
// and 0x10004e10c. The constant loaded at 0x10024cbc0 is rounded pi.
export function sampleAutohide(transition: AutohideTransition, nowMs: number) {
  const { from, to, startMs, durationMs } = transition;
  const elapsed = Math.max(0, Math.min(nowMs - startMs, durationMs));
  if (elapsed === durationMs) return { fraction: to, finished: true };
  const angle = (elapsed * f32(Math.PI)) / durationMs;
  const progress = 0.5 - 0.5 * Math.cos(angle);
  return { fraction: f32(from + f32(to - from) * progress), finished: false };
}
