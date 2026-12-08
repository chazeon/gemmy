// What both engines share: gathering parent results into a key, settling a value with early cutoff, and one async run.
import { type Failure, type Job, type Kept, Needs, type NodeSpec, type Result } from "./spec";

export const pending: Result<never> = { status: "pending" };

export function failureOf(error: unknown): Failure {
  return error instanceof Needs ? { needs: error.needs, question: error.question } : { error: String(error) };
}

// A node's key with the lowest watermark of the growing parents it consumed (none: undefined).
export interface Keyed {
  key: unknown;
  mark?: number;
}

export type Gathered = { kind: "values"; values: unknown[]; mark?: number } | { kind: "wait" } | { kind: "failed" };

// A failed parent blocks; a pending parent makes the node wait (a partial node takes a growing parent's value).
export function gather(results: readonly Result<unknown>[], partial: boolean): Gathered {
  if (results.some((r) => r.status === "failed")) return { kind: "failed" };
  const values: unknown[] = [];
  let mark: number | undefined;
  for (const r of results) {
    if (r.status === "ready") values.push(r.value);
    else if (partial && r.status === "pending" && r.growing) {
      values.push(r.growing.value);
      mark = Math.min(mark ?? Number.POSITIVE_INFINITY, r.growing.watermark);
    } else return { kind: "wait" };
  }
  return mark === undefined ? { kind: "values", values } : { kind: "values", values, mark };
}

// What a node remembers between runs.
export interface Slot<T> {
  kept?: Kept;
  lastKey?: unknown;
  lastReady?: { status: "ready"; value: T };
  stale?: { of: object; result: Result<T> };
}

// Pending, carrying the node's last ready value as `stale` (one object per ready result, so readers see no change).
export function pendingOf<T>(slot: Slot<T>): Result<T> {
  if (!slot.lastReady) return pending;
  if (slot.stale?.of !== slot.lastReady) {
    slot.stale = { of: slot.lastReady, result: { status: "pending", stale: slot.lastReady.value } };
  }
  return slot.stale.result;
}

// The result of a computed value: an equal value reuses the last ready result (the same object, so nothing downstream
// moves); a value computed from a growing parent is itself growing.
export function settle<T>(
  slot: Slot<T>,
  value: T,
  mark: number | undefined,
  equal: (a: T, b: T) => boolean,
): Result<T> {
  if (mark !== undefined) return { status: "pending", growing: { watermark: mark, value } };
  if (slot.lastReady && equal(slot.lastReady.value, value)) return slot.lastReady;
  slot.lastReady = { status: "ready", value };
  return slot.lastReady;
}

export const idleJob: Job<never> = { signal: new AbortController().signal, grow() {}, keep() {} };

// Starts one run of an async node. An aborted run cannot write: grow, keep, resolve and reject all check the signal.
export function startRun<T>(
  spec: NodeSpec<T>,
  keyed: Keyed,
  slot: Slot<T>,
  signal: AbortSignal,
  publish: (result: Result<T>) => void,
): void {
  let previous: Kept | undefined;
  if (slot.kept) {
    if (spec.resume?.(slot.lastKey, keyed.key)) previous = slot.kept;
    else slot.kept.release?.();
    slot.kept = undefined;
  }
  slot.lastKey = keyed.key;
  const job: Job<T> = {
    signal,
    grow: (growing) => {
      if (!signal.aborted) publish({ status: "pending", growing });
    },
    keep: (state) => {
      if (signal.aborted) state.release?.();
      else slot.kept = state;
    },
  };
  (async () => spec.run(keyed.key, job, previous))().then(
    (value) => {
      if (!signal.aborted) publish(settle(slot, value, keyed.mark, spec.equal));
    },
    (error) => {
      if (!signal.aborted) publish({ status: "failed", reason: failureOf(error) });
    },
  );
}
