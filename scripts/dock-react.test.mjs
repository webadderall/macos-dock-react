import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import Dock, { MacDock } from "macos-dock-react";

test("the packaged React Dock supports pointer, keyboard, stack and menu interactions", async t => {
  const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const { document, HTMLElement, PointerEvent, KeyboardEvent, MouseEvent } = window;
  // Exercise React events in a DOM without a layout engine or compositor.
  let resize;
  Object.assign(globalThis, {
    window, document, innerWidth: 1470, innerHeight: 956,
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(element) {
        if (element.classList.contains("mac-dock__viewport"))
          resize = width => this.callback([{ contentRect: { width } }]);
      }
      disconnect() {}
    },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  HTMLElement.prototype.showPopover = function () { this.style.display = "block"; };
  HTMLElement.prototype.hidePopover = function () { this.style.display = "none"; };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { get: () => 1470 });
  const find = selector => document.querySelector(selector);
  const root = createRoot(find("#root"));
  t.after(async () => {
    await act(() => root.unmount());
    window.close();
  });
  let activated, moved;
  const action = { id: "show", label: "Show", onActivate() { activated = "show"; } };
  const props = {
    items: [{ id: "one", actions: [action] }, { id: "two", kind: "folder", stack: [action] }],
    settings: { autohide: true, autohideDelayMs: 10 },
    onActivate(item) { activated = item.id; },
    onReorder(from, to) { moved = [from, to]; },
  };
  const pointer = (el, name, relatedTarget = null) => act(() => {
    el.dispatchEvent(new PointerEvent(name, { bubbles: true, pointerType: "mouse", relatedTarget }));
  });
  const key = (el, key, altKey = false) => act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, altKey, bubbles: true }));
  });
  const wait = () => act(() => new Promise(resolve => setTimeout(resolve, 30)));
  await act(() => root.render(createElement(MacDock, props)));
  assert.equal(Dock, MacDock);
  assert.match(find("head style").textContent, /\.mac-dock__shelf/);
  const dock = find(".mac-dock");
  const edge = find(".mac-dock__edge");
  const one = find('[data-id="one"]');
  const two = find('[data-id="two"]');
  assert.equal(one.style.width, "33px");
  assert.equal(one.style.height, "45px");
  assert.equal(dock.dataset.hidden, "true");
  await pointer(edge, "pointerover");
  await pointer(edge, "pointerout");
  await wait();
  assert.equal(dock.dataset.hidden, "true");
  await pointer(edge, "pointerover");
  await wait();
  assert.equal(dock.dataset.hidden, undefined);
  await pointer(edge, "pointerout", one);
  await pointer(one, "pointerover", edge);
  await act(() => one.click());
  assert.equal(activated, "one");
  await key(one, "ArrowRight");
  assert.ok(document.activeElement === two);
  await key(two, "ArrowLeft", true);
  assert.deepEqual(moved, ["two", "one"]);
  await act(() => two.click());
  assert.ok(document.activeElement === find(".stack button"));
  await key(find(".stack button"), "Escape");
  assert.equal(find(".stack"), null);
  assert.ok(document.activeElement === two);
  await act(() => { one.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  await act(() => find(".mac-dock-panel button").click());
  assert.equal(activated, "show");
  await act(() => one.blur());
  await pointer(one, "pointerout");
  assert.equal(dock.dataset.hidden, "true");
  await act(() => root.render(createElement(MacDock, { ...props, visible: false })));
  assert.equal(dock.hidden, true);

  const items = Array.from({ length: 15 }, (_, i) => ({ id: String(i) }));
  items.splice(13, 0, { id: "divider", kind: "separator" });
  await act(() => root.render(createElement(MacDock, {
    items, settings: { magnification: true, largeSize: 64 }, onActivate() {},
  })));
  for (const width of [482, 357, 720]) {
    await act(() => resize(width));
    const tile = find("button.mac-dock__tile");
    const shelf = find(".mac-dock__shelf");
    assert.equal(tile.style.top, "0px");
    assert.equal(tile.style.height, shelf.style.height);
    assert.equal(tile.style.padding, "7px 1px");
    assert.ok(parseFloat(find(".mac-dock__stage").style.width) <= width);
    if (width === 482) assert.ok(parseFloat(tile.style.width) > 22);
    if (width === 357) assert.equal(shelf.style.height, "34px");
    if (width === 720) assert.equal(shelf.style.height, "45px");
  }
});
