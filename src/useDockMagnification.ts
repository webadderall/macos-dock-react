import { useEffect, useRef, useState, type PointerEvent } from "react";
import { sampleAutohide } from "./dockAutohide";
import { dockMagnification, startMagnificationTransition } from "./dockMagnification";

export function useDockMagnification(enabled: boolean, tileSize: number, largeSize: number) {
  const [lens, setLens] = useState<ReturnType<typeof dockMagnification>>();
  const animation = useRef<number | null>(null);
  const center = useRef(0);
  const strength = useRef(0);
  const hovering = useRef(false);

  useEffect(() => {
    setLens(undefined);
    return () => {
      if (animation.current !== null) cancelAnimationFrame(animation.current);
      animation.current = null;
      strength.current = 0;
      hovering.current = false;
    };
  }, [enabled, tileSize, largeSize]);

  function transition(entering: boolean) {
    if (!enabled || entering === hovering.current) return;
    hovering.current = entering;
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    const start = performance.now();
    const change = startMagnificationTransition(tileSize, largeSize, strength.current, entering, start);
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    function draw(now: number) {
      const { fraction, finished } = sampleAutohide(change, reduceMotion ? start + change.durationMs : now);
      strength.current = fraction;
      setLens(fraction > 0 ? dockMagnification(tileSize, largeSize, center.current, fraction) : undefined);
      animation.current = finished ? null : requestAnimationFrame(draw);
    }
    draw(start);
  }

  function position(event: PointerEvent<HTMLDivElement>) {
    if (!enabled) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    center.current = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    if (!hovering.current) transition(true);
    else if (animation.current === null) {
      setLens(dockMagnification(tileSize, largeSize, center.current, strength.current));
    }
  }

  return {
    lens: enabled ? lens : undefined,
    pointerEvents: {
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType === "mouse" || event.buttons > 0) position(event);
      },
      onPointerEnter(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType === "mouse") position(event);
      },
      onPointerDown: position,
      onPointerLeave: () => transition(false),
      onPointerUp(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType !== "mouse") transition(false);
      },
      onPointerCancel: () => transition(false),
    },
  };
}
