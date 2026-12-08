// A plain pull evaluator with the same semantics as SignalsEngine and no reactive library: the test oracle. Async runs
// start through an injected scheduler, so a test decides when they begin.

import { type Graph } from "@/core/graph/port";
import {
  failureOf,
  gather,
  idleJob,
  type Keyed,
  pending,
  pendingOf,
  type Slot,
  settle,
  startRun,
} from "@/core/graph/run";
import { type InputSpec, type NodeRef, type NodeSpec, type Result } from "@/core/graph/spec";
import { sameValue } from "@/core/lib/same-value";

export type Scheduler = (task: () => void) => void;

interface State extends Slot<unknown> {
  keyed?: Keyed;
  result: Result<unknown>;
  abort?: AbortController;
}

interface Subscription {
  ref: NodeRef;
  fn: (result: Result<never>) => void;
  last?: Result<unknown>;
}

export class ReferenceEngine implements Graph {
  private readonly inputs = new Map<InputSpec<unknown>, { value: unknown; result: Result<unknown> }>();
  private readonly states = new Map<NodeSpec, State>();
  private readonly subscriptions = new Set<Subscription>();
  private batching = 0;
  private changed = false;

  constructor(private readonly schedule: Scheduler) {}

  set<T>(input: InputSpec<T>, value: T): void {
    const current = this.inputState(input);
    if (input.equal(current.value as T, value)) return;
    this.inputs.set(input as InputSpec<unknown>, { value, result: { status: "ready", value } });
    if (this.batching > 0) this.changed = true;
    else this.refresh();
  }

  batch(update: () => void): void {
    this.batching += 1;
    try {
      update();
    } finally {
      this.batching -= 1;
    }
    if (this.batching === 0 && this.changed) {
      this.changed = false;
      this.refresh();
    }
  }

  read<T>(ref: NodeRef<T>): Result<T> {
    return this.evaluate(ref) as Result<T>;
  }

  subscribe<T>(ref: NodeRef<T>, fn: (result: Result<T>) => void): () => void {
    const subscription: Subscription = { ref, fn: fn as Subscription["fn"] };
    this.subscriptions.add(subscription);
    this.deliver(subscription);
    return () => this.subscriptions.delete(subscription);
  }

  dispose(): void {
    this.subscriptions.clear();
    for (const state of this.states.values()) {
      state.abort?.abort();
      state.kept?.release?.();
    }
  }

  private inputState<T>(input: InputSpec<T>) {
    let state = this.inputs.get(input as InputSpec<unknown>);
    if (!state) {
      state = { value: input.initial, result: { status: "ready", value: input.initial } };
      this.inputs.set(input as InputSpec<unknown>, state);
    }
    return state;
  }

  // What an active effect does in the signals engine: after a change, every started async node and every
  // subscription looks at its key again.
  private refresh(): void {
    for (const [spec] of this.states) if (spec.async) this.evaluate(spec);
    this.notify();
  }

  private notify(): void {
    for (const subscription of [...this.subscriptions]) this.deliver(subscription);
  }

  private deliver(subscription: Subscription): void {
    const result = this.evaluate(subscription.ref);
    if (result === subscription.last) return;
    subscription.last = result;
    subscription.fn(result as Result<never>);
  }

  private evaluate(ref: NodeRef): Result<unknown> {
    if (ref.kind === "input") return this.inputState(ref).result;
    let state = this.states.get(ref);
    if (!state) {
      state = { result: pending };
      this.states.set(ref, state);
    }
    const gathered = gather(
      ref.parents.map((p) => this.evaluate(p)),
      ref.partial,
    );
    if (gathered.kind === "failed") {
      state.abort?.abort();
      state.keyed = undefined;
      return pendingOf(state);
    }
    if (gathered.kind === "wait") return pendingOf(state);
    const keyed = { key: ref.key(gathered.values), mark: gathered.mark };
    if (state.keyed && sameValue(state.keyed, keyed)) return state.result;
    state.abort?.abort();
    state.keyed = keyed;
    if (!ref.async) return this.runSync(ref, state, keyed);
    const abort = new AbortController();
    state.abort = abort;
    state.result = pendingOf(state);
    this.schedule(() => {
      if (abort.signal.aborted) return;
      startRun(ref, keyed, state, abort.signal, (result) => {
        state.result = result;
        this.notify();
      });
    });
    return state.result;
  }

  private runSync(spec: NodeSpec, state: State, keyed: Keyed): Result<unknown> {
    try {
      state.result = settle(state, spec.run(keyed.key, idleJob, undefined), keyed.mark, spec.equal);
    } catch (error) {
      state.result = { status: "failed", reason: failureOf(error) };
    }
    return state.result;
  }
}
