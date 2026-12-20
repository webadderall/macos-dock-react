import { useLayoutEffect, useRef } from "react";
import type { DockAction } from "./MacDock";

export function DockPanel({ anchor, actions, stack, label, close }: {
  anchor: HTMLElement;
  actions: readonly DockAction[];
  stack: boolean;
  label: string;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    panel.showPopover();
    function position() {
      const rect = anchor.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const left = Math.max(8, Math.min(x - panel.offsetWidth / 2, innerWidth - panel.offsetWidth - 8));
      panel.style.left = left + "px";
      panel.style.top = Math.max(8, rect.top - panel.offsetHeight - 16) + "px";
      panel.style.transformOrigin = (x - left) + "px bottom";
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    observer.observe(anchor);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    panel.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      panel.hidePopover();
    };
  }, [anchor]);

  return <div ref={ref} popover="auto" role="group" aria-label={label}
    className={stack ? "mac-dock-panel stack" : "mac-dock-panel"}
    onBlur={event => {
      if (event.relatedTarget && event.relatedTarget !== anchor && !event.currentTarget.contains(event.relatedTarget)) close();
    }}
    onToggle={event => { if (event.newState === "closed") close(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        anchor.focus({ preventScroll: true });
        return;
      }
      const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
      const index = buttons.findIndex(button => button === event.target);
      const columns = buttons.filter(button => button.offsetTop === buttons[0].offsetTop).length;
      const steps: Record<string, number> = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 };
      if (Object.hasOwn(steps, event.key)) {
        event.preventDefault();
        buttons[(index + steps[event.key] + buttons.length) % buttons.length]?.focus();
      }
    }}>
    {stack && <strong>{label}</strong>}
    {actions.map(action => <button type="button" key={action.id} onClick={() => {
      close();
      anchor.focus({ preventScroll: true });
      action.onActivate();
    }}>
      {action.icon && <img src={action.icon} alt="" draggable={false} />}
      <span>{action.label}</span>
    </button>)}
  </div>;
}
