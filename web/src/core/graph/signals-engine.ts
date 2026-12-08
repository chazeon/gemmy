// The page's engine: inputs are signals, sync nodes are computeds, an async node is a computed key plus an effect that
// aborts the running job and starts the next (docs/design/graph.md, "Evaluation"). The only importer of the library.
import { batch, computed, effect, type ReadonlySignal, type Signal, signal, untracked } from "@preact/signals-core";
import { sameValue } from "@/core/lib/same-value";
import { type Graph } from "./port";
import { failureOf, gather, idleJob, type Keyed, pending, pendingOf, type Slot, settle, startRun } from "./run";
import { type InputSpec, type NodeRef, type NodeSpec, type Result, type Rev } from "./spec";

type Cell<T> = ReadonlySignal<Result<T>>;
type KeyedState = ({ kind: "values" } & Keyed) | { kind: "wait" } | { kind: "failed" };

// A computed that returns its previous output when the next one is the same value, so equal keys cut off.
function stable<V>(fn: (previous: V | undefined) => V): ReadonlySignal<V> {
  let previous: V | undefined;
  return computed(() => {
    const next = fn(previous);
    if (previous === undefined || !sameValue(previous, next)) previous = next;
    return previous;
  });
}

export class SignalsEngine implements Graph {
  private readonly inputs = new Map<InputSpec<unknown>, Signal<{ value: unknown; rev: Rev }>>();
  private readonly cells = new Map<NodeRef, Cell<unknown>>();
  private readonly stops: (() => void)[] = [];

  set<T>(input: InputSpec<T>, value: T): void {
    const cell = this.inputSignal(input);
    const current = cell.peek();
    if (input.equal(current.value as T, value)) return;
    cell.value = { value, rev: current.rev + 1 };
  }

  batch(update: () => void): void {
    batch(update);
  }

  read<T>(ref: NodeRef<T>): Result<T> {
    return this.cell(ref).peek();
  }

  subscribe<T>(ref: NodeRef<T>, fn: (result: Result<T>) => void): () => void {
    const cell = this.cell(ref);
    const stop = effect(() => {
      const result = cell.value;
      untracked(() => fn(result));
    });
    this.stops.push(stop);
    return stop;
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
  }

  private inputSignal<T>(input: InputSpec<T>): Signal<{ value: unknown; rev: Rev }> {
    let cell = this.inputs.get(input as InputSpec<unknown>);
    if (!cell) {
      cell = signal({ value: input.initial as unknown, rev: 0 });
      this.inputs.set(input as InputSpec<unknown>, cell);
    }
    return cell;
  }

  // Parent cells are built first, outside any computed, so an async node's effect never starts inside one.
  private cell<T>(ref: NodeRef<T>): Cell<T> {
    let cell = this.cells.get(ref);
    if (!cell) {
      cell = ref.kind === "input" ? this.inputCell(ref) : this.nodeCell(ref);
      this.cells.set(ref, cell);
    }
    return cell as Cell<T>;
  }

  private inputCell<T>(input: InputSpec<T>): Cell<T> {
    const cell = this.inputSignal(input);
    return computed(() => ({ status: "ready", value: cell.value.value as T }));
  }

  private nodeCell<T>(spec: NodeSpec<T>): Cell<T> {
    const parents = spec.parents.map((p) => this.cell(p));
    const gathered = computed(() =>
      gather(
        parents.map((p) => p.value),
        spec.partial,
      ),
    );
    const slot: Slot<T> = {};
    const keyed = stable<KeyedState>((previous) => {
      const g = gathered.value;
      // A node holds its key (and an async node its running job) while a parent is pending: an equal result then
      // leaves it untouched.
      if (g.kind === "wait" && previous?.kind === "values") return previous;
      return g.kind === "values" ? { kind: "values", key: spec.key(g.values), mark: g.mark } : { kind: g.kind };
    });
    const mask = (outcome: Cell<T>): Cell<T> =>
      computed(() => (gathered.value.kind === "values" ? outcome.value : pendingOf(slot)));
    if (!spec.async) {
      return mask(
        computed(() => {
          const k = keyed.value;
          if (k.kind !== "values") return pendingOf(slot);
          try {
            return settle(slot, spec.run(k.key, idleJob, undefined) as T, k.mark, spec.equal);
          } catch (error) {
            return { status: "failed", reason: failureOf(error) };
          }
        }),
      );
    }
    const result = signal<Result<T>>(pending);
    this.stops.push(
      effect(() => {
        const k = keyed.value;
        if (k.kind !== "values") return;
        const abort = new AbortController();
        untracked(() => {
          result.value = pendingOf(slot);
          startRun(spec, k, slot, abort.signal, (r) => {
            result.value = r;
          });
        });
        return () => {
          abort.abort();
        };
      }),
      () => slot.kept?.release?.(),
    );
    return mask(result);
  }
}
