// One animation frame that draws: the loop ticks the stage quality, then reports the frame drawn (view/render/loop.ts).
import { type MovingQuality, type Quality } from "@/view/render/moving-quality";

export function drawFrame(quality: MovingQuality, now: number, level: Quality): void {
  quality.tick(now);
  quality.drawn(now, level);
}
