// The decorations of a folder's title row (tweakpane-adapter.ts draws the rest): the eye that shows or hides the item, the
// summary the page draws while the folder is shut, the origin icon, the "+" of an add row, and the color dot. Each is set on
// every refresh from the node, so a change of state does not rebuild the pane. The page's styles are in style.css.
import { CHANNEL_MAX } from "./color-hex";
import { EYE, EYE_OFF } from "./eye-icons";
import { ORIGIN_ICONS } from "./origin-icons";
import type { PaneNode, Rgba } from "./pane-model";

// The eye at the right end of an item's title row: a button (a 14 px icon in a 24 px hit area) that shows or hides the item
// without folding it. It is injected here, once per folder, and its commit is read on each click, so it always writes the
// latest node. Its icons are in eye-icons.ts.
const eyeVisible = new WeakMap<HTMLElement, { value: boolean; commit(next: boolean): void }>();

function showEye(button: HTMLElement, node: PaneNode & { kind: "folder" }): void {
  let eye = button.querySelector<HTMLButtonElement>(":scope > .dock-eye");
  if (node.visible === undefined) {
    eye?.remove();
    eyeVisible.delete(button);
    delete button.dataset.hidden;
    return;
  }
  if (eye === null) {
    eye = document.createElement("button");
    eye.type = "button";
    eye.className = "dock-eye";
    eye.addEventListener("click", (event) => {
      event.stopPropagation(); // the eye shows or hides the item; the folder keeps its fold
      event.preventDefault();
      const current = eyeVisible.get(button);
      current?.commit(!current.value);
    });
    button.append(eye);
  }
  eyeVisible.set(button, node.visible);
  const shown = node.visible.value;
  // The icon is redrawn only when the state changes, so a refresh during a press keeps the element under the pointer.
  if (eye.getAttribute("aria-pressed") !== String(shown)) eye.innerHTML = shown ? EYE : EYE_OFF;
  eye.setAttribute("aria-pressed", String(shown));
  eye.setAttribute("aria-label", `${shown ? "Hide" : "Show"} ${node.title}`);
  eye.title = `${shown ? "Hide" : "Show"} ${node.title}`;
  if (shown) delete button.dataset.hidden;
  else button.dataset.hidden = "";
}

// A folder's header: the title button's decorations, written on every refresh (so a change of state does not rebuild the
// pane). Its summary (the state it shows while shut) goes on the button as data-summary, which the page draws at the right,
// muted (style.css). Its eye, origin, draft mark and color dot are the others.
export function showFolderHeader(folder: { element: HTMLElement }, node: PaneNode & { kind: "folder" }): void {
  const button = folder.element.querySelector<HTMLElement>(":scope > .tp-fldv_b");
  if (button === null) return;
  showEye(button, node);
  button.dataset.summary = node.summary ?? "";
  button.title = node.title; // the full title, where the row truncates it (style.css)
  folder.element.style.display = node.hidden === true ? "none" : "";
  showOrigin(button, node);
  showDraftMark(button, node);
  showSwatch(button, node);
}

// A rule's origin: an icon at the start of its summary, automatic (detected) or manual (the user's own). It is a real element,
// labeled, so it is not icon-only for a screen reader. A row with no origin has none.
function showOrigin(button: HTMLElement, node: PaneNode & { kind: "folder" }): void {
  let mark = button.querySelector<HTMLElement>(":scope > .dock-origin");
  if (node.origin === undefined) {
    mark?.remove();
    return;
  }
  if (mark === null) {
    mark = document.createElement("span");
    mark.className = "dock-origin";
    mark.setAttribute("role", "img");
    button.append(mark);
  }
  const icon = ORIGIN_ICONS[node.origin];
  mark.setAttribute("aria-label", icon.label);
  mark.title = icon.label;
  mark.innerHTML = icon.svg;
}

// An add row (New bond, New shape) draws a "+" in the muted color (style.css).
function showDraftMark(button: HTMLElement, node: PaneNode & { kind: "folder" }): void {
  if (node.draft === true) button.dataset.draft = "";
  else delete button.dataset.draft;
}

function cssColor({ r, g, b, a }: Rgba): string {
  return `rgb(${r * CHANNEL_MAX} ${g * CHANNEL_MAX} ${b * CHANNEL_MAX} / ${a})`;
}

// The color dot before the name: its color as a CSS variable, and a dim flag for a hidden item (style.css).
function showSwatch(button: HTMLElement, node: PaneNode & { kind: "folder" }): void {
  if (node.swatch === undefined) {
    button.style.removeProperty("--swatch");
    delete button.dataset.swatch;
    delete button.dataset.dim;
    return;
  }
  button.style.setProperty("--swatch", cssColor(node.swatch.rgba));
  button.dataset.swatch = "";
  // A second color splits the dot down the middle (a bond rule that follows its two atoms' colors).
  if (node.swatch.second === undefined) {
    button.style.removeProperty("--swatch-2");
    delete button.dataset.split;
  } else {
    button.style.setProperty("--swatch-2", cssColor(node.swatch.second));
    button.dataset.split = "";
  }
  if (node.swatch.dim) button.dataset.dim = "";
  else delete button.dataset.dim;
}
