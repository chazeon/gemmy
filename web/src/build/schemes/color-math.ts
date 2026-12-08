// The color math behind the ghost colors: the HSV round trip, with the same operations in the same order as Python's
// colorsys, so both sides give the same colors.
import { type Color } from "@/core/model/ids";

// Python's % on floats: the result takes the sign of the divisor, and a tiny negative stays m - tiny (as CPython).
function pyMod(x: number, m: number): number {
  let r = x % m;
  if (r !== 0 && r < 0 !== m < 0) r += m;
  return r;
}

// colorsys.rgb_to_hsv, the same operations in the same order.
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const maxc = Math.max(r, g, b);
  const minc = Math.min(r, g, b);
  const rangec = maxc - minc;
  const v = maxc;
  if (minc === maxc) return [0, 0, v];
  const s = rangec / maxc;
  const rc = (maxc - r) / rangec;
  const gc = (maxc - g) / rangec;
  const bc = (maxc - b) / rangec;
  let h: number;
  if (r === maxc) h = bc - gc;
  else if (g === maxc) h = 2.0 + rc - bc;
  else h = 4.0 + gc - rc;
  h = pyMod(h / 6.0, 1.0);
  return [h, s, v];
}

// colorsys.hsv_to_rgb, the same operations in the same order.
function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  if (s === 0.0) return [v, v, v];
  const scaled = h * 6.0;
  const i = Math.trunc(scaled) % 6;
  const f = scaled - Math.trunc(scaled);
  const p = v * (1.0 - s);
  const q = v * (1.0 - s * f);
  const t = v * (1.0 - s * (1.0 - f));
  switch (i) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

// ghost_color: tinted glass, the same hue, saturation scaled, brightness `value`, alpha `opacity`.
export function ghostColor(color: Color, opacity: number, saturation: number, value: number): Color {
  const [h, s] = rgbToHsv(color[0], color[1], color[2]);
  const [r, g, b] = hsvToRgb(h, s * saturation, value);
  return [r, g, b, opacity];
}
