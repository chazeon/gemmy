// The presenter's rules (no three.js, no DOM): what the presenter must do for one frame tick. app/stage/presenter.ts takes the
// snapshot of the head, the scene on show and the selection (Shown), what the geometry was drawn at, and the clock, and decide()
// says which of four things to do: draw the head's sample (and move the selection's highlight with it), set the readout, describe
// the card, and ask for a redraw. decide() returns the state the next tick starts from; the presenter keeps it. The order of the
// rules is docs/design/presenter.md, "Drawing".
import { type CommittedSample } from "@/build/engine/types";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { visibilityChanged } from "@/view/draw-data/slot-mask";
import { type CardKey, cardChanged, type Shown } from "./model";
import { gateFrame, type ReadoutGate } from "./readout-gate";

// What the last tick left behind. The scene's source and the sample's topology revision are the ones the tick saw; the version counts up each
// time either changes (R43.3: a replaced or settled run and a delta bump the topology revision, a paint edit only the style revision,
// which draws again but leaves the card).
export interface PresentLast {
  // What the scene on show shows: a loaded scene's document, or a run's read (a restyled run is a new scene of the same read).
  readonly source: unknown;
  readonly topologyRevision: number | null;
  readonly version: number;
  readonly pending: boolean;
  readonly cardPending: boolean;
  readonly gate: ReadoutGate | null;
  readonly card: CardKey | null;
}

// Before the first tick: nothing seen, nothing drawn.
export const NOTHING_SEEN: PresentLast = {
  source: null,
  topologyRevision: null,
  version: 0,
  pending: false,
  cardPending: false,
  gate: null,
  card: null,
};

// What the geometry was last drawn for: the publication and its sample (null before the first draw).
export interface Drawing {
  readonly publication: RunPublication | null;
  readonly sample: CommittedSample | null;
}

export interface PresentInput {
  readonly shown: Shown;
  readonly drawing: Drawing;
  readonly held: boolean; // the slider is held (view/render/moving-quality.ts)
  readonly now: number; // ms, the readout's clock
}

export interface Presentation {
  // Step 1: the head's sample is drawn, and the selection's highlight follows the geometry.
  readonly drawSample: boolean;
  // Step 2: the frame the readout shows; null with no trajectory on the scene.
  readonly readout: number | null;
  readonly pending: boolean;
  readonly cardPending: boolean;
  // Step 3: the card is described from the committed sample now (not while the slider is held).
  readonly describeCard: boolean;
  // Step 4: a redraw is asked for when the geometry was drawn again.
  readonly redraw: boolean;
  readonly next: PresentLast;
}

// Whether two samples are the same drawing: the same revisions, frame and effective share.
function sameSample(a: CommittedSample | null, b: CommittedSample): boolean {
  return (
    a !== null &&
    a.topologyRevision === b.topologyRevision &&
    a.styleRevision === b.styleRevision &&
    a.k === b.k &&
    a.recordsK === b.recordsK &&
    a.alphaEff === b.alphaEff
  );
}

export function decide(input: PresentInput, last: PresentLast): Presentation {
  const { shown, drawing, held, now } = input;
  const scene = shown.scene;
  const publication = scene.publication;
  const { topologyRevision } = shown.sample;
  const source = publication?.loaded ?? publication?.read ?? null;
  const version =
    source === last.source && topologyRevision === last.topologyRevision ? last.version : last.version + 1;

  const drawSample =
    publication !== undefined &&
    (drawing.publication !== publication ||
      !sameSample(drawing.sample, shown.sample) ||
      visibilityChanged(publication.layout));

  // The gate holds the readout's frame while the head plays. A loaded scene is one frame, not a trajectory: it has no readout.
  const trajectory = publication !== undefined && publication.loaded === null;
  const pending = trajectory && shown.sample.k !== shown.frame;
  const gate = trajectory
    ? gateFrame(last.gate, shown.frame + 1, shown.playing && !pending && !last.pending, now)
    : null;
  const readout = gate === null ? null : gate.frame;

  const key: CardKey = {
    readout,
    version,
    selection: shown.selection,
    playing: shown.playing,
    k: shown.sample.k,
    alpha: shown.sample.alphaEff,
    recordsK: shown.sample.recordsK,
    held,
  };
  // A decoded frame can draw during a drag. Its measurements wait for the release.
  const cardPending = pending || (held && source === last.source && last.cardPending);
  const changed = last.cardPending || cardChanged(last.card, key);

  return {
    drawSample,
    readout,
    pending,
    cardPending,
    describeCard: !cardPending && changed && !held,
    redraw: drawSample,
    next: { source, topologyRevision, version, pending, cardPending, gate, card: changed ? key : last.card },
  };
}
