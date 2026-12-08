// The stage's one moving-quality state (view/render/moving-quality.ts), and the level the last frame was drawn in. The loop
// records the level of each frame it draws; the outline toggle reads it, so a toggle never resets a lower level.
import { MovingQuality, type Quality } from "./moving-quality";

export const stageQuality = new MovingQuality();

let drawnLevel: Quality = "full";

export function currentLevel(): Quality {
  return drawnLevel;
}

export function recordLevel(level: Quality): void {
  drawnLevel = level;
}
