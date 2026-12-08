// Two renderings of one view, compared within one pixel (phase-4 contract R49.5): a pixel differs when no pixel in the 3 x 3 around it
// in the other picture is within the channel tolerance, so a silhouette moved by a pixel's rounding is the same picture.
const CHANNELS = 4;
const CHANNEL_TOLERANCE = 24; // of 255: three's shading of the same triangle differs by rounding only
const REACH = 1;

export interface PixelDiff {
  pixels: number;
  covered: number; // the pixels either picture draws something in
  differing: number;
}

function near(a: ImageData, b: ImageData, at: { x: number; y: number }): boolean {
  const from = (at.y * a.width + at.x) * CHANNELS;
  for (let dy = -REACH; dy <= REACH; dy++) {
    for (let dx = -REACH; dx <= REACH; dx++) {
      const x = at.x + dx;
      const y = at.y + dy;
      if (x < 0 || y < 0 || x >= b.width || y >= b.height) continue;
      const to = (y * b.width + x) * CHANNELS;
      let within = true;
      for (let c = 0; c < CHANNELS; c++) within &&= Math.abs(a.data[from + c] - b.data[to + c]) <= CHANNEL_TOLERANCE;
      if (within) return true;
    }
  }
  return false;
}

export function comparePictures(a: ImageData, b: ImageData): PixelDiff {
  let covered = 0;
  let differing = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const at = (y * a.width + x) * CHANNELS;
      if (a.data[at + 3] > 0 || b.data[at + 3] > 0) covered += 1;
      if (!near(a, b, { x, y }) || !near(b, a, { x, y })) differing += 1;
    }
  }
  return { pixels: a.width * a.height, covered, differing };
}
