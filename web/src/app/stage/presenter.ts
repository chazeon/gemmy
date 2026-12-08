// The presenter: the one sink of what a trajectory shows. Each frame tick (view/render/loop.ts) it takes one snapshot of the
// play head, the scene on show and the selection (Shown, view/playback/model.ts), and decide() (view/playback/present-rules.ts) says
// what to draw from it: the head's sample is drawn, the readout's frame is set, the card is described, and a redraw is asked for.
// This file does those steps on the page. A publication, a seek or a selection each change one of decide's inputs, and the next
// tick draws from the new snapshot.
import { batch, signal } from "@preact/signals-core";
import { type CommittedSample } from "@/build/engine/types";
import { type Playhead, playheadInto } from "@/view/playback/head";
import { playback, type Shown } from "@/view/playback/model";
import { decide, NOTHING_SEEN, type PresentLast } from "@/view/playback/present-rules";
import { stageQuality } from "@/view/render/stage-quality";
import { loaded, requestRender } from "@/view/state";
import { drawn } from "./committed";
import { describeSelection, refreshSelection, selection } from "./picking";
import { drawSample, sampleAt } from "./trajectory-motion";

// The frame the readout shows, counted from 1; null with no trajectory on show.
export const readoutFrame = signal<number | null>(null);
export const framePending = signal(false);
export const cardPending = signal(false);

// The presenter's state, made once by whoever wires the page (main.ts) and handed to presentFrame. `shown` is reused from tick
// to tick, so the frame loop allocates no snapshot; `last` is what the last tick decided.
type Reusable<T> = { -readonly [K in keyof T]: T[K] };
export interface PresenterState {
  readonly shown: Reusable<Shown>;
  readonly head: Playhead;
  last: PresentLast;
}

// The sample before any is drawn: the revisions of no publication.
const NO_SAMPLE: CommittedSample = { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 };

export function createPresenterState(): PresenterState {
  return {
    shown: { scene: loaded.peek(), frame: 0, sample: NO_SAMPLE, playing: false, selection: null },
    head: { k: 0, alpha: 0 },
    last: NOTHING_SEEN,
  };
}

// Each frame tick, from view/render/loop.ts: the snapshot is decided and drawn.
export function presentFrame(state: PresenterState): void {
  const scene = loaded.value;
  const { publication } = scene;
  const { shown, head } = state;
  shown.scene = scene;
  playheadInto(
    head,
    playback.drawTime.peek(),
    publication?.exactSample ? publication.store.frames.length : (publication?.frames ?? 0),
  );
  shown.frame = head.k;
  shown.playing = playback.playing.peek();
  shown.sample = publication === undefined ? NO_SAMPLE : sampleAt(publication, head, shown.playing);
  shown.selection = selection.peek();

  const onCanvas = drawn.peek();
  const decision = decide(
    {
      shown,
      drawing: { publication: onCanvas?.publication ?? null, sample: onCanvas?.sample ?? null },
      held: stageQuality.held(),
      now: performance.now(),
    },
    state.last,
  );

  if (decision.drawSample && publication !== undefined) {
    drawSample(publication, shown.sample);
    refreshSelection();
  }
  batch(() => {
    readoutFrame.value = decision.readout;
    framePending.value = decision.pending;
    cardPending.value = decision.cardPending;
    if (decision.describeCard) describeSelection();
  });
  if (decision.redraw) requestRender();
  state.last = decision.next;
}
