// The graph's spec (docs/design/graph.md): inputs and nodes as plain data. No reactive library, no DOM.
import { sameValue } from "@/core/lib/same-value";

// An input's revision: a counter, bumped when `set` gives a value that differs by the input's equality.
export type Rev = number;

export type Need = "types" | "format" | "label-elements";
// A question (the user must answer, `question` is what the card draws) or an error.
export type Failure = { needs: Need; question?: unknown } | { error: string };

// A question thrown from a run: the node fails with `{ needs, question }` until an answer changes its key.
export class Needs extends Error {
  constructor(
    readonly needs: Need,
    readonly question?: unknown,
  ) {
    super(`needs ${needs}`);
  }
}

// Partial output so far, with its watermark (frames so far).
export interface Growing<T> {
  watermark: number;
  value: T;
}

export type Result<T> =
  | { status: "pending"; growing?: Growing<T>; stale?: T } // stale: the last ready value, kept on show
  | { status: "ready"; value: T }
  | { status: "failed"; reason: Failure };

// Resumable state a run leaves for the next run of the same node; `release` frees it when it is not resumed.
export interface Kept {
  state: unknown;
  release?: () => void;
}

// The whole async contract of a run.
export interface Job<T> {
  signal: AbortSignal; // aborted when the key changes or the graph is disposed
  grow(partial: Growing<T>): void;
  keep(state: Kept): void;
}

// What a consumer draws: the ready value, or the last ready one while a new value is computed.
export function held<T>(result: Result<T>): T | undefined {
  return result.status === "ready" ? result.value : result.status === "pending" ? result.stale : undefined;
}

export interface InputSpec<T> {
  kind: "input";
  name: string;
  initial: T;
  equal: (a: T, b: T) => boolean;
}

// biome-ignore lint/suspicious/noExplicitAny: the default makes `NodeSpec` mean a node of any value type
export interface NodeSpec<T = any, K = any> {
  kind: "node";
  name: string;
  parents: readonly NodeRef[];
  // biome-ignore lint/suspicious/noExplicitAny: parent values are typed at `node()`
  key: (parents: any[]) => K;
  run: (key: K, job: Job<T>, previous?: Kept) => T | Promise<T>;
  async: boolean;
  equal: (a: T, b: T) => boolean; // early cutoff: an equal result leaves the children valid
  partial: boolean; // the node consumes its parents' growing partials, and itself grows with them
  resume?: (previous: K, next: K) => boolean; // true: the next run gets the kept state, else it is released
  where: "anywhere" | "client";
}

// biome-ignore lint/suspicious/noExplicitAny: a reference to an input or node of any value type
export type NodeRef<T = any> = InputSpec<T> | NodeSpec<T, any>;
export type ValuesOf<P extends readonly NodeRef[]> = { [I in keyof P]: P[I] extends NodeRef<infer V> ? V : never };

export interface NodeDef<P extends readonly NodeRef[], K, T> {
  name: string;
  parents: P;
  key: (parents: ValuesOf<P>) => K;
  run: (key: K, job: Job<T>, previous?: Kept) => T | Promise<T>;
  equal?: (a: T, b: T) => boolean;
  partial?: boolean;
  resume?: (previous: K, next: K) => boolean;
  where?: "anywhere" | "client";
}

export function input<T>(name: string, initial: T, equal: (a: T, b: T) => boolean = sameValue): InputSpec<T> {
  return { kind: "input", name, initial, equal };
}

function declare<P extends readonly NodeRef[], K, T>(def: NodeDef<P, K, T>, async: boolean): NodeSpec<T, K> {
  return { equal: sameValue, partial: false, where: "anywhere", ...def, kind: "node", async } as NodeSpec<T, K>;
}

// A node computed synchronously from its parents.
export function node<P extends readonly NodeRef[], K, T>(def: NodeDef<P, K, T>): NodeSpec<T, K> {
  return declare(def, false);
}

// A node whose `run` returns a Promise: started when read, aborted when its key changes.
export function asyncNode<P extends readonly NodeRef[], K, T>(def: NodeDef<P, K, T>): NodeSpec<T, K> {
  return declare(def, true);
}
