import { type SceneConfig } from "@/build/config/config";
import { type FactSegment, PAINTED_COLLECTIONS, runPainter } from "@/build/engine/style-run";
import { drawingConfig } from "@/build/motion/drawing-config";
import { type RangePayload, type RunRange } from "@/build/motion/run-protocol";
import { type ExactStore, type ExactTables } from "./exact-store";

export function restyle(
  store: ExactStore,
  config: SceneConfig,
  { kind, blocks }: { kind: RunRange["header"]["kind"]; blocks: Iterable<ExactTables> },
): void {
  const paint = runPainter(drawingConfig(config), kind);
  for (const block of blocks) {
    for (const name of PAINTED_COLLECTIONS) {
      type Payload = RangePayload<typeof name>;
      const resolve = paint[name] as (part: FactSegment<Payload, unknown>) => Payload;
      block[name].repaint(resolve as never);
    }
  }
  Object.assign(store.metadata.materials, Object.fromEntries(paint.materials));
}
