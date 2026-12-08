// The unit cell's box across loads: a structure with no periodic axis (a made-up box, R27) starts with its unit cell hidden,
// and the next structure with a periodic axis shows it again, unless the user hid or showed it themselves. The page's own
// changes are told apart from the user's by a flag, so a change the user makes is never undone by the next load.
import { effect } from "@preact/signals-core";
import { showUnitCell } from "@/view/state";

// Whether the unit cell was hidden by the page (a structure with no periodic axis) and not by the user: a change the page
// did not make clears it, so the user's own choice, either way, is never undone by the next load.
let boxHiddenForOpenCell = false;
let pageChangingBox = false;
effect(() => {
  showUnitCell.value;
  if (!pageChangingBox) boxHiddenForOpenCell = false;
});
function setBoxByPage(on: boolean): void {
  pageChangingBox = true;
  showUnitCell.value = on;
  pageChangingBox = false;
}

// The unit cell starts hidden when no axis is periodic (a made-up box, R27): there is no cell to see. The View toggle still
// shows it. The next structure with a periodic axis shows it again, unless the user hid it themselves.
export function startCellBox(periodic: readonly boolean[], firstShown: boolean): void {
  if (!periodic.some(Boolean)) {
    if (!firstShown) return;
    boxHiddenForOpenCell = showUnitCell.peek() || boxHiddenForOpenCell;
    const hidingIt = showUnitCell.peek() || boxHiddenForOpenCell;
    setBoxByPage(false);
    boxHiddenForOpenCell = hidingIt;
  } else if (boxHiddenForOpenCell) {
    setBoxByPage(true);
    boxHiddenForOpenCell = false;
  }
}
