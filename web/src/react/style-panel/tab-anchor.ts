// A tab switch the user makes keeps the tab bar they clicked where it is on screen. The Atoms, Bonds and Shapes sections switch
// their tabs together, so the switch can grow or shrink the sections above the one clicked; the dock's scroll then moves by
// that change, so the bar does not jump. The dock is the element marked data-dock-scroll.
export function keepBarInPlace(bar: HTMLElement, change: () => void): void {
  const dock = bar.closest<HTMLElement>("[data-dock-scroll]") as HTMLElement;
  const offset = () => bar.getBoundingClientRect().top - dock.getBoundingClientRect().top;
  const before = offset();
  change();
  requestAnimationFrame(() => {
    dock.scrollTop += offset() - before;
  });
}
