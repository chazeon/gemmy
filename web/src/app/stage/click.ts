// Double-clicks (no three.js, no DOM): two clicks close in time and place are a double-click, about the browsers' own
// double-click time. A pair is used up, so a third click starts a new one. app/stage/picking.ts takes the clicks.
export const DOUBLE_CLICK_MS = 350;
export const DOUBLE_CLICK_SLOP_PX = 10; // a second tap may land a little way from the first

export interface Click {
  readonly at: number; // ms
  readonly x: number;
  readonly y: number;
}

// Whether `click` completes a double-click after `previous`, and the click to remember for the next one.
export function clickAfter(previous: Click | null, click: Click): { double: boolean; last: Click | null } {
  if (previous === null) return { double: false, last: click };
  const quick = click.at - previous.at <= DOUBLE_CLICK_MS;
  const near = Math.hypot(click.x - previous.x, click.y - previous.y) <= DOUBLE_CLICK_SLOP_PX;
  if (!quick || !near) return { double: false, last: click };
  return { double: true, last: null };
}
