// Which slots are drawn on a frame (phase-4 contract R35.2, R49.1). The vertex shader places every piece, so the CPU's part of a frame
// is only to say which pieces exist on it. A slot is drawn on frame k when its record's segment there holds the slot's variant (a solid
// also needs its topology's face key); a reserved piece of a bond is drawn when the bond's count of pieces, from its length on the
// segment's first frame, is past its index. That changes only where a record's segment starts or ends, so a step from frame to
// frame looks only at the records listed at the frames it crosses (slot-watch.ts), and the records a delta touched. Each look writes
// the slot's live numbers into the layout's own buffers, and the buffers' dirty spans tell the meshes what to upload.
import { advanceCoverage, recordHidden, styleCanChangeBringers, visibilityChanged, visibilityDrawn } from "./slot-mask";
import { LIVE_COUNT, LIVE_FLOATS, LIVE_SHOWN } from "./slot-refs";
import { type InstanceSlot, type Owner, type SlotCursor, type SolidSlot } from "./slot-types";
import { type DrawSource, lengthAtFrame } from "./slot-update";
import { acquireSolid, maskSolid, releaseSolid } from "./solid-slots";

// What a look at one owner is made from: the layout, the run's frames and the frame.
type Look = DrawSource & { k: number };

let pass = 0;

// Brings every slot's drawn state to frame k: the owners listed at the frames crossed since the last call, the owners a delta
// touched, or every owner when the last frame is unknown or far. `sample` is the committed sample the frame is drawn at.
export function updateVisibility(source: DrawSource): void {
  const { layout, sample } = source;
  const k = sample.recordsK ?? sample.k;
  const look = { ...source, k };
  pass += 1;
  const appearing: number[] = [];
  const visit = (owner: Owner) => {
    if (owner.stamp === pass) return;
    owner.stamp = pass;
    lookAt(look, owner, appearing);
  };
  const last = layout.shownAt;
  // A different hull or completing bond can bring in a site under the same
  // rule number. Its style may change even when the atom's bringers stay equal.
  const all =
    visibilityChanged(layout) ||
    last === null ||
    !layout.watch.walkable(last, k) ||
    (last !== k && styleCanChangeBringers(layout));
  for (const owner of advanceCoverage(layout, k, all)) visit(owner);
  if (all) {
    for (const collection of [layout.atoms, layout.bonds, layout.arrows, layout.solids]) collection.forEach(visit);
  } else {
    layout.watch.between(last!, k, visit);
    layout.touched.forEach(visit);
  }
  for (const index of appearing) {
    const slot = layout.slots[index] as SolidSlot;
    acquireSolid(layout, slot, index);
    if (!layout.shown[index]) maskSolid(layout.solidGroups[slot.group], slot, false);
  }
  layout.touched.clear();
  layout.shownAt = k;
  visibilityDrawn(layout);
}

// A reading of one owner's slots at frame k.
function lookAt(look: Look, owner: Owner, appearing: number[]): void {
  const { layout, k } = look;
  const segment = owner.cursor.at(k);
  const hidden = segment === null || recordHidden(layout, owner, k);
  let length: number | undefined;
  for (const index of owner.slots) {
    const slot = layout.slots[index];
    if (slot.kind === "instance") length = setInstance(look, slot, { index, segment: hidden ? null : segment, length });
    else {
      const active =
        segment?.payload.includes(slot.variant) === true &&
        slot.faceCursor.at(k)?.payload.includes(slot.faceKey) === true;
      if (active && slot.cell === -1) appearing.push(index);
      else if (active) maskSolid(layout.solidGroups[slot.group], slot, !hidden);
      else if (slot.cell !== -1) releaseSolid(layout, slot);
      layout.shown[index] = active && !hidden;
    }
  }
}

// The bond length a gate counts from, found once per look: the length between the bond's ends on the segment's first frame.
function setInstance(
  look: Look,
  slot: InstanceSlot,
  input: {
    index: number;
    segment: ReturnType<SlotCursor["at"]>;
    length?: number;
  },
): number | undefined {
  const { layout } = look;
  const { index, segment } = input;
  let { length } = input;
  let shown = segment?.payload.includes(slot.variant) === true;
  let count = 0;
  if (shown && slot.gate !== undefined && segment !== null) {
    length ??= segment.run.firstLength ?? lengthAtFrame(look, slot.gate.ends, segment.run.start);
    count = slot.gate.countOf(length);
    shown = slot.gate.index < count && slot.gate.takes(count);
  }
  layout.shown[index] = shown;
  const live = layout.instanceGroups[slot.group].live;
  const numbers = live.storage();
  const at = LIVE_FLOATS * slot.index;
  const flag = shown ? 1 : 0;
  if (numbers[at + LIVE_SHOWN] === flag && numbers[at + LIVE_COUNT] === count) return length;
  numbers[at + LIVE_SHOWN] = flag;
  numbers[at + LIVE_COUNT] = count;
  live.touch(at, at + LIVE_FLOATS);
  return length;
}
