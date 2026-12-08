// The port consumers call (docs/design/graph.md): nothing else of an engine is visible.
import { type InputSpec, type NodeRef, type Result } from "./spec";

export interface Graph {
  // Sets an input; a value equal to the current one changes nothing.
  set<T>(input: InputSpec<T>, value: T): void;
  // Runs `update`, whose sets take effect together: nodes and subscriptions see only the state after the last one.
  batch(update: () => void): void;
  // The node's result now. Reading starts what the node needs; nothing runs before a read or a subscription.
  read<T>(ref: NodeRef<T>): Result<T>;
  // Calls `fn` with the current result and then with each change; returns the unsubscribe.
  subscribe<T>(ref: NodeRef<T>, fn: (result: Result<T>) => void): () => void;
  // Aborts every running job, releases kept state and stops every subscription.
  dispose(): void;
}
