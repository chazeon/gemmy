// The presenter's frame rules (view/playback/present-rules.ts decide), the browser cases of the audit's §7 re-expressed without a
// page: a fake stage holds what was last drawn and the last tick's state, a fake clock gives each tick its time (ms), and the scene
// on show is an object with a publication. Each test runs the ticks in order, as view/render/loop.ts does.
import { describe, expect, it } from "vitest";
import { FrameWindow } from "@/build/engine/frame-window";
import { type CommittedSample } from "@/build/engine/types";
import { type LiveSelection } from "@/build/selection/live";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { type Shown } from "@/view/playback/model";
import { decide, NOTHING_SEEN, type Presentation, type PresentLast } from "@/view/playback/present-rules";
import { type LoadedScene } from "@/view/state";

// The last frame of a run of FRAMES frames (the head's frames count from 0 here; the readout shows k + 1).
const FRAMES = 20;
const LATE = FRAMES - 2;

// A run's publication: a fresh object per read, with a layout of its own, so a replaced or restyled run is a new layout.
const newPublication = (loaded: unknown = null): RunPublication =>
  ({ layout: {} as SlotLayout, frames: FRAMES, loaded }) as unknown as RunPublication;
// The scene on show: an object whose publication is set in place.
const sceneWith = (publication: RunPublication | undefined): LoadedScene => ({ publication }) as LoadedScene;

interface Head {
  readonly k: number;
  readonly retainedFrame?: number;
  // The share the head is at, and the share the geometry is drawn at (a stepping interval draws at zero).
  readonly alpha?: number;
  readonly alphaEff?: number;
  readonly playing?: boolean;
  readonly held?: boolean;
  readonly now: number;
  readonly selection?: LiveSelection | null;
  // The topology and style revisions of the sample (R43.3); both 1 unless a test moves them.
  readonly topology?: number;
  readonly style?: number;
}

// The presenter's state across ticks, as app/stage/presenter.ts keeps it.
class Stage {
  last: PresentLast = NOTHING_SEEN;
  scene: LoadedScene;
  // What the geometry was last drawn for: the publication and its sample.
  private drawnFor: RunPublication | null = null;
  private drawnAt: CommittedSample | null = null;

  constructor(scene: LoadedScene) {
    this.scene = scene;
  }

  tick(head: Head): Presentation {
    const alpha = head.alpha ?? 0;
    const sample = {
      topologyRevision: head.topology ?? 1,
      styleRevision: head.style ?? 1,
      k: head.retainedFrame ?? head.k,
      alphaEff: head.alphaEff ?? alpha,
    };
    const shown = {
      scene: this.scene,
      frame: head.k,
      sample,
      playing: head.playing ?? false,
      selection: head.selection ?? null,
    } as Shown;
    const decision = decide(
      {
        shown,
        drawing: { publication: this.drawnFor, sample: this.drawnAt },
        held: head.held ?? false,
        now: head.now,
      },
      this.last,
    );
    if (decision.drawSample) {
      this.drawnFor = this.scene.publication ?? null;
      this.drawnAt = sample;
    }
    this.last = decision.next;
    return decision;
  }
}

describe("the presenter's frame rules", () => {
  it("keeps the head number pending while the drawing window decodes an evicted frame", () => {
    const stage = new Stage(sceneWith(newPublication()));
    const requested: number[] = [];
    const window = new FrameWindow({ request: (k) => requested.push(k), changed() {} });
    window.first = 6;
    window.last = 10;
    const selection = { collection: "atoms", entity: "1" } as LiveSelection;
    stage.tick({ k: 6, selection, now: 0 });
    window.follow({ k: 2, playing: false, length: FRAMES, windowed: true });
    expect(requested).toEqual([2]);
    expect(stage.tick({ k: 2, retainedFrame: window.nearest(2), selection, now: 20 })).toMatchObject({
      readout: 3,
      pending: true,
      describeCard: false,
    });
    expect(window.accepts(2, 1, 5)).toBe(true);
    window.first = 1;
    window.last = 5;
    expect(stage.tick({ k: 2, retainedFrame: window.nearest(2), selection, now: 40 })).toMatchObject({
      readout: 3,
      pending: false,
      drawSample: true,
      describeCard: true,
    });
  });

  it("keeps the selection card waiting until a drag is released after decode", () => {
    const stage = new Stage(sceneWith(newPublication()));
    const selection = { collection: "atoms", entity: "1" } as LiveSelection;
    stage.tick({ k: 6, selection, now: 0 });
    expect(stage.tick({ k: 2, retainedFrame: 6, selection, held: true, now: 20 })).toMatchObject({
      pending: true,
      describeCard: false,
    });
    expect(stage.tick({ k: 2, selection, held: true, now: 40 })).toMatchObject({
      readout: 3,
      pending: false,
      drawSample: true,
      describeCard: false,
      cardPending: true,
    });
    expect(stage.tick({ k: 2, selection, held: false, now: 60 })).toMatchObject({
      pending: false,
      cardPending: false,
      describeCard: true,
    });
  });

  it("draws a publication at the head, then again only when the frame or the effective share changes", () => {
    const stage = new Stage(sceneWith(newPublication()));
    expect(stage.tick({ k: 3, now: 0 }).drawSample).toBe(true);
    expect(stage.tick({ k: 3, now: 20 }).drawSample).toBe(false);
    expect(stage.tick({ k: 4, now: 40 }).drawSample).toBe(true);
    expect(stage.tick({ k: 4, now: 80 }).drawSample).toBe(false);
    const share = stage.tick({ k: 4, alpha: 0.5, now: 120 });
    expect(share.drawSample).toBe(true);
    expect(share.redraw).toBe(true);
    expect(stage.tick({ k: 4, alpha: 0.5, now: 160 }).drawSample).toBe(false);
  });

  it("a head inside a stepping interval draws once: the effective share stays zero", () => {
    const stage = new Stage(sceneWith(newPublication()));
    expect(stage.tick({ k: 6, now: 0 }).drawSample).toBe(true);
    for (const alpha of [0.2, 0.5, 0.9]) {
      expect(stage.tick({ k: 6, alpha, alphaEff: 0, now: 10 * alpha }).drawSample).toBe(false);
    }
    expect(stage.tick({ k: 7, alpha: 0, alphaEff: 0, now: 100 }).drawSample).toBe(true);
  });

  it("draws a publication of another read, or of a new layout, even at the same frame", () => {
    const stage = new Stage(sceneWith(newPublication()));
    stage.tick({ k: 5, now: 0 });
    stage.scene = sceneWith(newPublication());
    expect(stage.tick({ k: 5, now: 10 }).drawSample).toBe(true);
    expect(stage.tick({ k: 5, now: 20 }).drawSample).toBe(false);
  });

  it("a pause shows the head frame and its card at once", () => {
    // Playing from frame 5: the readout holds frame 6 for 160 ms, so the head at frame 7 (100 ms later) still shows 6.
    const stage = new Stage(sceneWith(newPublication()));
    stage.tick({ k: 5, playing: true, now: 1000 });
    expect(stage.tick({ k: 7, playing: true, now: 1100 }).readout).toBe(6);
    // Paused at frame 7 ten ms later: the readout is the head's frame at once, and the card follows it.
    const paused = stage.tick({ k: 7, playing: false, now: 1110 });
    expect(paused.readout).toBe(8);
    expect(paused.describeCard).toBe(true);
    // The same paused frame again: the card is not described a second time.
    const again = stage.tick({ k: 7, playing: false, now: 1200 });
    expect(again.readout).toBe(8);
    expect(again.describeCard).toBe(false);
  });

  it("while playing the card follows the readout frame alone; paused, it follows the drawn share too", () => {
    const stage = new Stage(sceneWith(newPublication()));
    expect(stage.tick({ k: 5, playing: true, now: 0 }).describeCard).toBe(true);
    expect(stage.tick({ k: 5, alpha: 0.2, playing: true, now: 10 }).describeCard).toBe(false);
    expect(stage.tick({ k: 5, alpha: 0.2, playing: false, now: 20 }).describeCard).toBe(true);
    expect(stage.tick({ k: 5, alpha: 0.7, playing: false, now: 30 }).describeCard).toBe(true);
  });

  it("a delta or a settled run describes the card again, a paint edit only draws, and the readout stays", () => {
    const publication = newPublication();
    const stage = new Stage(sceneWith(publication));
    stage.tick({ k: 5, now: 0 });
    // A delta grows the same layout: the stage puts another publication on the same scene under a new topology revision. The grown
    // run is drawn again (its new slots) and the card is described again, for it may hold what the card names.
    stage.scene.publication = { ...publication, frames: FRAMES + 5 };
    const grown = stage.tick({ k: 5, now: 10, topology: 2 });
    expect(grown.drawSample).toBe(true);
    expect(grown.describeCard).toBe(true);
    expect(grown.readout).toBe(6);
    // A paint edit has a layout and a style revision of its own: it is drawn again and the card is left as it was.
    stage.scene = sceneWith(newPublication());
    const restyled = stage.tick({ k: 5, now: 20, topology: 2, style: 2 });
    expect(restyled.drawSample).toBe(true);
    expect(restyled.describeCard).toBe(false);
    expect(restyled.readout).toBe(6);
    expect(stage.tick({ k: 5, now: 30, topology: 2, style: 2 }).describeCard).toBe(false);
  });

  it("a late frame keeps the readout and the card through a settled run", () => {
    const stage = new Stage(sceneWith(newPublication()));
    stage.tick({ k: 0, now: 0 });
    const late = stage.tick({ k: LATE, now: 1000 });
    expect(late.readout).toBe(LATE + 1);
    // The settled run replaces the layout under a new topology revision: the head is still the late frame.
    stage.scene = sceneWith(newPublication());
    const settled = stage.tick({ k: LATE, now: 1010, topology: 2 });
    expect(settled.readout).toBe(LATE + 1);
    expect(settled.describeCard).toBe(true);
    expect(stage.tick({ k: LATE, now: 1020, topology: 2 }).describeCard).toBe(false);
  });

  it("a loaded scene is one frame, not a trajectory: it has no readout, and it is drawn once", () => {
    const stage = new Stage(sceneWith(newPublication({ atoms: [] })));
    const first = stage.tick({ k: 0, now: 0 });
    expect(first.readout, "no frame without a trajectory").toBeNull();
    expect(first.drawSample).toBe(true);
    expect(stage.tick({ k: 0, now: 10 }).drawSample).toBe(false);
  });

  it("an empty stage draws nothing and shows no frame", () => {
    const stage = new Stage(sceneWith(undefined));
    const empty = stage.tick({ k: 0, now: 0 });
    expect(empty.drawSample).toBe(false);
    expect(empty.readout).toBeNull();
  });

  it("a held slider holds the card until it is let go, then describes it once", () => {
    const stage = new Stage(sceneWith(newPublication()));
    stage.tick({ k: 2, now: 0 });
    const held = stage.tick({ k: 3, held: true, now: 10 });
    expect(held.describeCard, "not while the slider is held").toBe(false);
    expect(stage.tick({ k: 3, held: true, now: 20 }).describeCard).toBe(false);
    expect(stage.tick({ k: 3, held: false, now: 30 }).describeCard, "letting go describes the card").toBe(true);
    expect(stage.tick({ k: 3, held: false, now: 40 }).describeCard).toBe(false);
  });
});
