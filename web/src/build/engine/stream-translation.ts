// t(k) in a stream (phase-4 contract §3 "Keep centered", R13.3, R50): the translation that puts the reference's center at the
// target, frame by frame, from the debounced partition (the reference is the fragment that holds its lowest atom) and the frame's
// far atoms. A frame whose reference is all far keeps the latest computable translation within W.

import { CenterHistory, type ReferenceGroup } from "./centering";
import { type FrameBuffer } from "./stream-frames";
import { type PartitionStream, type PartitionVersion } from "./stream-partition";
import { type FragmentPartition, type PlacementContext } from "./types";

export class TranslationStream {
  // t(k) is known for the frames before this one.
  through = 0;
  private readonly history: CenterHistory;
  private readonly forVersion = new WeakMap<PartitionVersion, FragmentPartition>();

  constructor(
    private readonly context: PlacementContext,
    private readonly reference: ReferenceGroup,
    window: number,
  ) {
    this.history = new CenterHistory(window);
    if (context.centerTarget === null) this.through = Number.POSITIVE_INFINITY;
  }

  get translated(): number {
    return this.context.centerTarget === null ? 0 : this.through;
  }

  // Frames before `through` get their translation, from the first that has none.
  advance(through: number, frames: FrameBuffer, partition: PartitionStream): void {
    const { centerTarget, offset } = this.context;
    if (centerTarget === null) return;
    for (; this.through < through; this.through++) {
      const k = this.through;
      const frame = frames.at(k);
      frame.translation = this.history.step(k, {
        reference: this.reference,
        target: centerTarget,
        offset,
        partition: this.partitionOf(partition.versionAt(k)),
        frame: 0,
        positions: frame.fractions,
        far: frame.far,
      });
    }
  }

  // The reference's fragment ids of a version, as the partition a one-frame step reads.
  private partitionOf(version: PartitionVersion): FragmentPartition | null {
    const { group, members } = this.reference;
    if (group === null) return null;
    let own = this.forVersion.get(version);
    if (own === undefined) {
      own = [new Map([[group, Int32Array.from(members, (atom) => version.atoms[atom])]])];
      this.forVersion.set(version, own);
    }
    return own;
  }
}
