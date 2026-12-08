// Axis labels for the live overlay and PNG export.
import { computed } from "@preact/signals-core";
import { Color } from "three";
import { AXIS_FONT, AXIS_LETTERS, LOOK } from "@/core/config";
import { stage } from "@/view/camera/rig";
import { captureMode } from "@/view/page/capture";
import { systemDark, theme } from "@/view/page/theme";
import { camera, loaded, requestRender, showAxes } from "@/view/state";
import { colorVar, cssVar, MAX_PIXEL_RATIO } from "./draw";
import { latticeInView, triadLayout } from "./triad-layout";

export const triadStyle = computed(() => {
  void [theme.value, systemDark.value];
  return { background: new Color(colorVar("--bg")), font: cssVar("--label") };
});
const axisColors = LOOK.axisColors.map((base) => new Color(base));
const ink = new Color();

// The size in the font-loading request. Any size loads the face, so this only names it.
const FONT_LOAD_PX = 16;
const AXIS_FONT_STYLE = "italic 700"; // the axis letters' face: the bundled bold italic

const triadCanvas = document.getElementById("triad") as HTMLCanvasElement;
const triadContext = triadCanvas.getContext("2d") as CanvasRenderingContext2D;

// The axis faces join the page once, as FontFace objects: the bold italic for the letters and the regular italic for
// the a/b/c buttons (app/react/toolbar.tsx). The triad waits for the bold one, since a canvas never falls back to another font and
// redraws by itself: the letters are skipped until it has loaded, and requestRender then draws them.
for (const [weight, base64] of Object.entries(AXIS_FONT.faces)) {
  document.fonts.add(
    new FontFace(AXIS_FONT.family, `url(data:font/ttf;base64,${base64})`, { style: "italic", weight }),
  );
}
let axisFontReady = false;
document.fonts.load(`${AXIS_FONT_STYLE} ${FONT_LOAD_PX}px "${AXIS_FONT.family}"`).finally(() => {
  axisFontReady = true;
  requestRender();
});

// The live view's letters: the page's canvas, at the page's pixel ratio.
export function drawLiveTriad(inset: number): void {
  drawTriad(triadCanvas, triadContext, Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO), false, inset);
}

// Draws the letters into `canvas`, sized to the stage at `dpr` pixels per CSS pixel. A transparent image (the PNG
// export) has no page background to fade toward, so its faded letters are drawn at their opacity instead.
export function drawTriad(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  dpr: number,
  transparent: boolean,
  inset = 0,
): void {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  const pixelsWide = Math.round(width * dpr);
  const pixelsHigh = Math.round(height * dpr);
  if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
  if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
  if (canvas.style.width !== `${width}px`) canvas.style.width = `${width}px`;
  if (canvas.style.height !== `${height}px`) canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!axisFontReady || captureMode || !showAxes.value) return; // capture mode and the Axes toggle off draw no letters
  const lattice = latticeInView(loaded.value.lattice, camera.value.quaternion);
  const { background, font } = triadStyle.value;
  const { items, fontSize } = triadLayout(lattice, width, height, inset);
  ctx.save();
  ctx.font = `${AXIS_FONT_STYLE} ${fontSize}px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { index, fade, label } of items) {
    if (transparent) ctx.globalAlpha = 1 - fade;
    ctx.fillStyle = transparent
      ? LOOK.axisColors[index]
      : ink.copy(axisColors[index]).lerp(background, fade).getStyle();
    ctx.fillText(AXIS_LETTERS[index], label.x, label.y);
  }
  ctx.restore();
}
