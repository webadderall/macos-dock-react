// Dock 26B5091g arm64e, 0x10002d8a4 and 0x10002d91c.
// Launch uses a 350 ms half-period. Notification bounces use integer
// milliseconds and rest for the remainder of a 2 s cycle.
export function bounceHeight(elapsed: number, attention: boolean) {
  if (!attention) {
    const distance = (elapsed % 700 - 350) / 350;
    return Math.fround(1 - distance * distance);
  }
  let time = Math.round(elapsed % 2000);
  for (const [duration, height] of [[500, 1], [326, 0.5], [212, 0.25]]) {
    if (time <= duration) {
      const distance = (time - duration / 2) / (duration / 2);
      return Math.fround(height * (1 - distance * distance));
    }
    time -= duration;
  }
  return 0;
}
