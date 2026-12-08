// What the stages change from one frame to the next (phase-4 contract R47): the interval producer reads the stages only through
// `StageChanges` (interval-mirror.ts), and this file makes them from the settled run's intervals; the stream's stages (stream-stages.ts) give theirs as events.
// `settledChanges`: the settled run's intervals (image runs, machine runs, epoch occurrences). Each interval's start and end
//     is an event on its frame, so a frame's changes are the events on it: the far mask is the only per-frame array read.

import { type ImageIds } from "@/build/engine/interval-ids";
import { type OccurrenceChange, type StageChanges } from "@/build/engine/interval-mirror";
import { type Epochs } from "./run-epochs";
import { type RunSettled } from "./run-facts";

function farChanges(now: Uint8Array, before: Uint8Array | null): { atom: number; far: boolean }[] {
  const changes: { atom: number; far: boolean }[] = [];
  for (let atom = 0; atom < now.length; atom++) {
    if (now[atom] !== (before === null ? 0 : before[atom])) changes.push({ atom, far: now[atom] === 1 });
  }
  return changes;
}

// The settled run's changes, by frame: the events of its intervals.
export function settledChanges(settled: RunSettled, imagesById: ImageIds): (k: number) => StageChanges {
  const count = settled.prepared.frames.length;
  const events = Array.from(
    { length: count },
    (): StageChanges => ({ placed: [], bonds: [], clusters: [], far: [], occurrences: [] }),
  );
  const at = (k: number): StageChanges | null => (k < count ? events[k] : null);
  const pairEvents = (
    list: readonly { pair: string; rule: number; runs: readonly { start: number; end: number }[] }[],
    into: "bonds" | "clusters",
  ) => {
    for (const [machine, { pair, rule, runs }] of list.entries()) {
      const [i, j, shift] = pair.split("|");
      const S = shift.split(",").map(Number) as [number, number, number];
      const edge = { machine, i: Number(i), j: Number(j), S, rule };
      for (const run of runs) {
        at(run.start)?.[into].push({ ...edge, on: true });
        at(run.end)?.[into].push({ ...edge, on: false });
      }
    }
  };
  pairEvents(settled.machines.bonds, "bonds");
  pairEvents(settled.machines.clusters, "clusters");
  settled.images.forEach((images, atom) => {
    for (const { n, runs, copies } of images) {
      const site = imagesById.intern(atom, n);
      for (const run of runs) {
        const copy = (frame: number) => copies.some((span) => span.start <= frame && frame < span.end);
        at(run.start)?.placed.push({ site, copy: copy(run.start) });
        for (const span of copies) {
          if (span.start > run.start && span.start < run.end) at(span.start)?.placed.push({ site, copy: true });
          if (span.end > run.start && span.end < run.end) at(span.end)?.placed.push({ site, copy: false });
        }
        at(run.end)?.placed.push({ site, copy: null });
      }
    }
  });
  const occurrences = (epochs: Epochs) => {
    const sets: OccurrenceChange[][] = Array.from({ length: count }, () => []);
    for (const [key, list] of epochs) {
      const [center, rule] = key.split("#").map(Number);
      for (const occurrence of list) {
        if (occurrence.run.end < count) at(occurrence.run.end)?.occurrences.push({ center, rule, occurrence: null });
        sets[occurrence.run.start]?.push({ center, rule, occurrence });
      }
    }
    sets.forEach((set, k) => {
      at(k)?.occurrences.push(...set);
    });
  };
  occurrences(settled.epochs);
  let before: Uint8Array | null = null;
  return (k) => {
    const changes = events[k];
    changes.far = farChanges(settled.machines.far[k], before);
    before = settled.machines.far[k];
    return changes;
  };
}
