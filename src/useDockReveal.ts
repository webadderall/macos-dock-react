import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { autohideTravel, sampleAutohide, startAutohideTransition } from "./dockAutohide";

// DockBarMouseEventHandler on 26B5091g, 0x1000a9bd4 and 0x1000ab8fc.
export function useDockReveal(enabled: boolean, height: number, tileSize: number,
  pinned: boolean, delay = 150, timeModifier = 1) {
  const stage = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef(0);
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const hidden = enabled && !over && !focused && !pinned;
  const fraction = useRef(Number(hidden));

  function cancel() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }

  function arm(x: number) {
    cancel();
    origin.current = x;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setOver(true);
    }, delay);
  }

  useEffect(() => {
    if (!enabled) {
      setOver(false);
      setFocused(false);
      return;
    }
    function reset() {
      cancel();
      setOver(false);
      setFocused(false);
    }
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("blur", reset);
      cancel();
    };
  }, [enabled]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const layout = { tileSize, distanceTop: height - tileSize - 12, distanceBottom: 7,
      currentFish: 0, revealTarget: tileSize, timeModifier: Math.max(0, timeModifier) };
    const change = startAutohideTransition(layout, fraction.current, hidden, performance.now());
    const instant = !enabled || focused || fraction.current === change.to ||
      matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const draw = (now: number) => {
      const sample = sampleAutohide(change, instant ? Infinity : now);
      fraction.current = sample.fraction;
      el.style.transform = sample.fraction ? `translateY(${sample.fraction * autohideTravel(layout)}px)` : "";
      if (!sample.finished) frame = requestAnimationFrame(draw);
    };
    draw(change.startMs);
    return () => cancelAnimationFrame(frame);
  }, [hidden, enabled, focused, height, tileSize, timeModifier]);

  return { stage, hidden, setFocused, cancel, enter() { cancel(); setOver(true); },
    leave() { cancel(); setOver(false); }, arm,
    move(x: number, buttons: number) {
      if (timer.current !== undefined && Math.abs(x - origin.current) > (buttons ? 5 : 2)) arm(x);
    },
  };
}
