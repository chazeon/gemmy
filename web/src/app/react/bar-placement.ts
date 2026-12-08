// Where the player bar goes, and how wide it may be (docs/ui.md, "Player bar"). The bar is centered on the island layer,
// between the lens row and the corner island, one --gap from each. With less room than --bar-level-min it goes above the
// bottom row instead, as on a phone, and then takes the layer's width less the edge on each side. The room is measured,
// not worked out from the grid: the lens row is fixed to the window and folds, and the corner island moves with the dock,
// so the grid alone does not give the room.
import { useLayoutEffect, useState } from "react";
import { byId } from "@/view/page/dom";

export interface BarPlacement {
  room: number;
  above: boolean;
}

// The islands whose boxes the placement reads: a fold of the lens row or a slide of the dock changes one of them.
const WATCHED_IDS = ["ui", "lens-column", "corner-buttons"];

function cssNumber(style: CSSStyleDeclaration, name: string): number {
  return parseFloat(style.getPropertyValue(name));
}

// The right edge of the lens row plus one gap. With no lens row showing, the layer's left edge plus its edge.
function lensRightEdge(layer: DOMRect, gap: number, edge: number): number {
  const lensIslands = [...byId("lens-column").querySelectorAll<HTMLElement>(".island")].filter(
    (island) => island.getClientRects().length > 0,
  );
  if (lensIslands.length === 0) return layer.left + edge;
  return Math.max(...lensIslands.map((island) => island.getBoundingClientRect().right)) + gap;
}

// The corner island's left edge less one gap. With no corner island showing, the layer's right edge less its edge.
function cornerLeftEdge(layer: DOMRect, gap: number, edge: number): number {
  const corner = byId("corner-buttons");
  if (corner.getClientRects().length === 0) return layer.right - edge;
  return corner.getBoundingClientRect().left - gap;
}

function barPlacement(): BarPlacement {
  const style = getComputedStyle(document.documentElement);
  const gap = cssNumber(style, "--gap");
  const edge = cssNumber(style, "--edge");
  const layer = byId("ui").getBoundingClientRect();
  const center = (layer.left + layer.right) / 2;
  const roomEachSide = Math.min(center - lensRightEdge(layer, gap, edge), cornerLeftEdge(layer, gap, edge) - center);
  // Whole pixels: the room moves with the dock's slide, and a fraction would change the placement every frame.
  const room = Math.round(Math.max(0, 2 * roomEachSide));
  if (room >= cssNumber(style, "--bar-level-min")) return { room, above: false };
  return { room: Math.round(layer.width - 2 * edge), above: true };
}

// The placement, read again when the layer, the lens row or the corner island changes size. An unchanged placement keeps its
// object, so the bar does not render again.
export function usePlacement(): BarPlacement {
  const [placement, setPlacement] = useState<BarPlacement>({ room: 0, above: false });
  useLayoutEffect(() => {
    const update = () =>
      setPlacement((previous) => {
        const next = barPlacement();
        return next.room === previous.room && next.above === previous.above ? previous : next;
      });
    update();
    const watch = new ResizeObserver(update);
    for (const id of WATCHED_IDS) watch.observe(byId(id));
    return () => watch.disconnect();
  }, []);
  return placement;
}
