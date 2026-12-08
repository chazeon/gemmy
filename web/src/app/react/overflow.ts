// The fade on a row that scrolls: its edges are marked after each draw, so a button hidden past an edge shows the fade.
// The watch is dropped before the next draw and on unmount, so a row that is gone is not kept.
// useScrollEdges gives the same edges as state, for a control that is drawn only while its side has more (the chevrons).
import { type RefObject, useLayoutEffect, useState } from "react";

const EDGE_SLACK_PX = 2; // a scroll position this close to an end counts as the end (sub-pixel rounding)
const watched = new Map<HTMLElement, () => void>();

// Which edges have more hidden past them: the scroll position is not at that end. A row that is not drawn has no width,
// so it has no edge with more.
export interface Edges {
  left: boolean;
  right: boolean;
}
export function edgesOf(el: HTMLElement): Edges {
  const { scrollLeft, scrollWidth, clientWidth } = el;
  return {
    left: scrollLeft > EDGE_SLACK_PX,
    right: scrollLeft + clientWidth < scrollWidth - EDGE_SLACK_PX,
  };
}

function markOverflow(el: HTMLElement): void {
  const edges = edgesOf(el);
  el.classList.toggle("more-left", edges.left);
  el.classList.toggle("more-right", edges.right);
}

// Watches a scroller (its scroll, and the window's size once) and marks its edges now. The returned function stops the
// watch and removes the scroll listener.
function watchOverflow(el: HTMLElement): () => void {
  if (!watched.has(el)) {
    const onScroll = () => markOverflow(el);
    el.addEventListener("scroll", onScroll, { passive: true });
    watched.set(el, onScroll);
  }
  markOverflow(el);
  return () => {
    const onScroll = watched.get(el);
    if (onScroll === undefined) return;
    el.removeEventListener("scroll", onScroll);
    watched.delete(el);
  };
}
window.addEventListener("resize", () => {
  for (const el of watched.keys()) markOverflow(el);
});

export function useOverflowFade(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) return watchOverflow(el);
  });
}

const NO_EDGES: Edges = { left: false, right: false };

// The scroller's edges, measured after each draw (the first one after the layout), and again when its size changes (a
// resize, or a child that grows or shrinks) or it scrolls. The effect has no dependencies, so the observed
// children are the current ones after every draw. A measurement that changes nothing keeps the state, so it does not loop.
export function useScrollEdges(ref: RefObject<HTMLElement | null>): Edges {
  const [edges, setEdges] = useState(NO_EDGES);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const measure = () =>
      setEdges((previous) => {
        const next = edgesOf(el);
        return next.left === previous.left && next.right === previous.right ? previous : next;
      });
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    for (const child of el.children) sizes.observe(child);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      sizes.disconnect();
      el.removeEventListener("scroll", measure);
    };
  });
  return edges;
}
