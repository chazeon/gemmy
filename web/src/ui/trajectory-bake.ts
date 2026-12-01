// The bake of a trajectory (docs/plans/motion.md §10.7h): the worker bakes the bonds and polyhedra that form and break as it
// reads them. Once the pairs are known, the whole-run scene is built from them here, and it is the scene on show
// (trajectory-session.ts sceneOnShow). A file with no bond or polyhedron rule has no pair to bake: its pairs are none, and
// its whole-run scene is built here when the read ends, with no worker round trip. A recompile may change the rules: the
// worker then retunes the candidates it kept, or the file is read again (the worker keeps no frames).
import { type BakeRules, sameExceptTuning } from "../compile/baked";
import { DEFAULT_SKIN } from "../compile/candidates";
import type { ResolvedConfig } from "../compile/config";
import { MAX_TUNED_HYSTERESIS } from "../compile/connectivity";
import { motionMap } from "../compile/motion-points";
import type { MotionMap } from "../compile/motion";
import type { Molecules } from "../compile/molecules";
import type { WanderHit } from "../compile/motion-wander";
import { wanderKey } from "../compile/motion-wander";
import { bakeRules } from "../compile/motion-rules";
import { scanWanderHitsSteps, wholeRunSteps } from "../compile/motion-topology";
import type { BakeMessage } from "../motion/protocol";
import { cancel, openTrajectory, retuneBake } from "../scene/motion-client";
import type { Scene } from "../types";
import { reasonWithout } from "../errors";
import { note } from "./message";
import { runSliced } from "./sliced-run";
import { attach } from "./trajectory-motion";
import {
  counts,
  currentSession,
  currentWhole,
  guarded,
  guardedAsync,
  isLatestWholeRun,
  type Pairs,
  type Session,
} from "./trajectory-session";

// The rules a scene bakes with: its kinds and form distances (compile/motion-rules.ts), at the config's hysteresis and
// debounce, and the default skin. Null for a scene with no visible bond or polyhedron rule, which has no pair to bake.
// motionMap rejects a scene that does not fit the trajectory.
export function rulesFor(doc: Scene, config: ResolvedConfig, atomCount: number): BakeRules | null {
  const hasPairRule = config.bonds.some((rule) => rule.visible) || config.polyhedra.some((rule) => rule.visible);
  if (!hasPairRule) return null;
  const map = motionMap(doc, atomCount);
  const connectivity = { hysteresis: config.motion.hysteresis, debounce: config.motion.debounce };
  return bakeRules(doc, map, atomCount, config, connectivity, DEFAULT_SKIN);
}

// The pairs of a file with no pair rule: none, as an empty table has them.
function noPairs(): Pairs {
  const none = () => ({
    i: new Int32Array(0),
    j: new Int32Array(0),
    shift: new Int32Array(0),
    first: new Int32Array(1),
    start: new Int32Array(0),
    end: new Int32Array(0),
  });
  return { bonds: none(), links: none() };
}

// The worker's bake (its open's, or a retune's): its pairs are the ones the whole-run scene is built from. A bake made with
// rules the scene no longer has (a recompile came while it was on the way) is dropped; the recompile's own bake follows.
export function onBake(bake: BakeMessage): void {
  const current = currentSession();
  // The bake comes after the first batch, so the atom count is known.
  if (current === null || current.read.atomCount === null || current.bake.bakedRules !== current.bake.rules) return;
  current.bake.arrived = true;
  // A retune sent after this bake was asked for answers next: show only the last one.
  current.bake.owed -= 1;
  if (current.bake.owed > 0) return;
  setPairs(current, { bonds: bake.bonds, links: bake.links });
}

// A bake that failed in the worker: the frames are good, so the trajectory keeps playing on the scene it has (the frame-0
// topology, gated as before any bake), and the message line says the bake failed.
export function bakeFailed(fileName: string, message: string): void {
  const current = currentSession();
  if (current !== null) current.bake.owed = 0;
  note({ title: `The bake for ${fileName} failed`, detail: reasonWithout(fileName, message), kind: "error" });
}

// The pairs become known (or, after a recompile, unknown again): the whole-run scene is built from them and shown.
function setPairs(current: Session, pairs: Pairs | null): void {
  current.bake.pairs = pairs;
  current.bake.pairsVersion += 1;
  void showWholeRun(current);
}

// The wandering images' scan of the frame-0 scene. It is the costly part of a whole-run scene (every atom and frame), and it
// reads only the points, the cell and the motion settings (wanderKey) and the frames: a style edit keeps them, so the scan
// the session holds is reused, and only a geometry change scans again. It runs in slices (compile/slice.ts), and is null
// when this build was stopped.
async function wanderHitsOf(
  current: Session,
  map: MotionMap,
  wanted: () => boolean,
): Promise<readonly WanderHit[] | null> {
  const { frameZero, config, read } = current;
  const key = wanderKey(frameZero, config, current.molecules);
  const kept = current.wander;
  if (kept !== null && kept.key === key && kept.frames === read.frames && kept.base === read.base) return kept.hits;
  const hits = await runSliced(
    scanWanderHitsSteps(frameZero, map, read.frames, config, read.base, current.molecules),
    wanted,
  );
  if (hits === null) return null;
  current.wander = { key, frames: read.frames, base: read.base, hits };
  return hits;
}

// Builds the whole-run scene for the pairs known, and shows it in place of the scene on show, with the camera kept. Nothing is
// built while the pairs are unknown, or while the whole-run scene for them is built already. The scans run in slices, so the
// page stays responsive, and the scene is shown once, when they are done. A build that starts later (new pairs, a recompile)
// makes this one stale: it stops at its next yield (isLatestWholeRun) and shows nothing.
async function showWholeRun(current: Session): Promise<void> {
  const pairs = current.bake.pairs;
  const atomCount = current.read.atomCount;
  if (pairs === null || atomCount === null || currentWhole(current) !== null) return;
  current.wholeRun += 1;
  const run = current.wholeRun;
  const wanted = () => isLatestWholeRun(current, run);
  // Like attach's, these reject a scene the pairs do not fit, and that failure is the file's to report.
  const whole = await guardedAsync(current.fileName, async () => {
    const map = motionMap(current.frameZero, atomCount);
    const hits = await wanderHitsOf(current, map, wanted);
    if (hits === null) return null;
    return runSliced(
      wholeRunSteps(
        current.frameZero,
        map,
        current.read.frames,
        pairs.bonds,
        pairs.links,
        current.config,
        current.read.base,
        hits,
        current.molecules,
      ),
      wanted,
    );
  });
  if (whole === undefined || whole === null || !wanted()) return;
  current.whole = {
    frameZero: current.frameZero,
    pairsVersion: current.bake.pairsVersion,
    configVersion: current.configVersion,
    scene: whole.scene,
    alive: whole.alive,
  };
  current.showScene(whole.scene);
  attach();
}

// The recompile of the scene on show (ui/structure-config.ts): the scene is the new one, compiled from `config`, so the
// motion is built for it again, with frame 0's topology. The frames and the play head stay. Its rules may differ, so it is
// baked again once the first read is done: by the worker's retune when only the hysteresis or debounce moved, else by a
// second read of the file.
export function sceneRecompiled(doc: Scene, config: ResolvedConfig, molecules: Molecules | null): void {
  const current = currentSession();
  if (current === null) return;
  current.frameZero = doc;
  current.config = config;
  current.molecules = molecules;
  current.configVersion += 1;
  current.bake.pairs = null;
  current.bake.pairsVersion += 1;
  current.wholeRun += 1; // a whole-run build in the air is for the old scene: it stops
  const rules = guarded(current.fileName, () => rulesFor(doc, config, current.headAtoms));
  if (rules === undefined) return;
  current.bake.rules = rules;
  attach();
  if (current.read.done) rebakeOrRetune(current);
}

// The read has ended. A file with no pair rule has its pairs now (none), so its whole-run scene is built here, and a bake a
// worker is still making (given the rules a recompile turned off during the read) is obsolete: the worker stops, and its
// candidates go with it. Otherwise a recompile during the read may have moved the rules after the worker was given them,
// so the bake is made again.
export function readEnded(current: Session): void {
  if (current.bake.rules === null) {
    cancel();
    current.bake.bakedRules = null;
    current.bake.arrived = false;
    current.bake.owed = 0;
    if (current.bake.pairs === null) setPairs(current, noPairs());
  } else if (current.bake.bakedRules !== current.bake.rules) {
    rebake(current);
  }
}

// Whether the worker's kept candidates can bake the new rules: its first bake is in, only the hysteresis and debounce moved,
// and the hysteresis is within the band the candidates cover (MAX_TUNED_HYSTERESIS).
function canRetune(current: Session, rules: BakeRules, bakedRules: BakeRules): boolean {
  return current.bake.arrived && rules.hysteresis <= MAX_TUNED_HYSTERESIS && sameExceptTuning(rules, bakedRules);
}

// The bake after a recompile, once the read is done. When the worker can retune, it bakes its kept candidates again
// (retuneBake): no read. Otherwise the file is read again (rebake). The rules must fit the candidates the worker kept.
function rebakeOrRetune(current: Session): void {
  const { rules, bakedRules } = current.bake;
  if (rules !== null && bakedRules !== null && canRetune(current, rules, bakedRules)) {
    current.bake.bakedRules = rules;
    current.bake.owed += 1;
    retuneBake(rules.hysteresis, rules.debounce);
    return;
  }
  rebake(current);
}

// Bakes the session's rules with a fresh read of the file: its frames are the ones already held, so only the bake is kept.
// With no pair rule there is nothing to bake, so the pairs are none.
function rebake(current: Session): void {
  current.bake.bakedRules = current.bake.rules;
  current.bake.arrived = false;
  current.bake.owed = current.bake.rules === null ? 0 : 1;
  // A bake still on its way was made with the old rules: it must not arrive (with no rules now, nothing would tell it apart).
  cancel();
  if (current.bake.rules === null) {
    setPairs(current, noPairs());
    return;
  }
  counts.fileReads += 1;
  openTrajectory(
    current.request.file,
    current.request.options,
    current.bake.rules,
    "rebake",
    {
      onFrames: () => undefined,
      onDone: () => undefined,
      onBake,
      onBakeFailed: (message) => bakeFailed(current.fileName, message),
      onIndex: () => undefined,
      // The frames are good: a rebake that cannot read or start only loses its bake (as a bake that fails does).
      onError: (message) => bakeFailed(current.fileName, message),
    },
    current.request.binary ?? null,
    current.config.cell.periodic,
    current.request.kept ?? null,
  );
}
