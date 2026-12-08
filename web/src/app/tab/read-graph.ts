// A tab's read as a graph: what the read takes from the tab, and how it is run, stopped and resumed.
// The inputs are the tab's source and the cards' answers; the async node `structure` reads the source with them.
// A question is the run's Needs: the node fails with it. A types question's `resume` is the run's kept state: the next
// run calls it with the answers when only the types answer changed, and otherwise it is released.
// A TabRead lives as long as one read. Stopping it (a restart, a declined question, a close) aborts the run, releases the
// paused read and settles the caller waiting on it. The trajectory's graph (build/derived/nodes.ts) lives only while the tab
// is shown. The design is docs/design/graph.md.

import { errorText } from "@/core/errors";
import { SignalsEngine } from "@/core/graph/signals-engine";
import { asyncNode, type Failure, input, Needs, type NodeSpec, type Result } from "@/core/graph/spec";
import { sameValue } from "@/core/lib/same-value";
import { type Answers, type Source } from "@/core/model/session";
import { nameOf } from "@/view/scene/source";
import { type Loaded, type NeedsInput, type Resume } from "./read-input";
import { ConfigFileError } from "./type-resolution";

// Reads a source for a tab (app/shell/show-tab.ts), with the cards' answers and the signal it checks.
export type SourceReader = (source: Source, answers: Answers, signal: AbortSignal) => Promise<Loaded>;

// What a read settles to: the scene, or a failure (a question for the card, or an error).
export type ReadResult = Exclude<Result<Loaded>, { status: "pending" }>;

// What a read that is stopped before it finishes settles to: the error a read that did not finish shows (app/shell/loader.ts
// reloadShown, which names it the same way), so the callers waiting on it move on.
const STOPPED: ReadResult = { status: "failed", reason: { error: "the read did not finish" } };

// The failure of a read that is a question: the card draws it (the run's Needs carries the NeedsInput).
function question(failure: Failure): NeedsInput | null {
  return "needs" in failure ? (failure.question as NeedsInput) : null;
}

function readNodes(reader: SourceReader, initial: Source, answered: Answers) {
  const source = input<Source>("source", initial, (a, b) => a === b);
  const answers = input<Answers>("answers", answered);
  const structure: NodeSpec<Loaded> = asyncNode({
    name: "structure",
    parents: [source, answers] as const,
    // A source holds files, which sameValue cannot tell apart: it enters the key as a function, equal only to itself.
    key: ([s, a]) => ({ source: () => s, answers: a }),
    // Only the types answer changed: the next run continues the kept read.
    resume: (previous, next) =>
      previous.source() === next.source() &&
      sameValue({ ...previous.answers, types: null }, { ...next.answers, types: null }),
    run: async ({ source: s, answers: a }, job, previous): Promise<Loaded> => {
      const read = s();
      try {
        return await (previous === undefined ? reader(read, a, job.signal) : (previous.state as Resume)(a, job.signal));
      } catch (error) {
        const asked = error instanceof Needs ? (error.question as NeedsInput) : null;
        if (asked?.need === "types" && asked.paused !== undefined && asked.resume !== undefined) {
          const { paused, resume } = asked;
          job.keep({ state: resume, release: () => paused.cancel() });
        }
        if (asked !== null) throw error;
        // A config's own error names its file; any other starts with what the tab was loading.
        throw error instanceof ConfigFileError
          ? error
          : new Error(`Could not load ${nameOf(read)}: ${errorText(error)}`);
      }
    },
    equal: (a, b) => a === b,
  });
  return { answers, structure };
}

export class TabRead {
  private readonly engine = new SignalsEngine();
  private readonly nodes: ReturnType<typeof readNodes>;
  private readonly abort = new AbortController();
  // The callers waiting on this read: a result releases them all, a stop settles them with STOPPED.
  private readonly waiting: Array<(result: ReadResult) => void> = [];
  // The one engine subscription that serves the waiting callers, made by the first of them and ended when the read settles
  // or stops.
  private unsubscribe: (() => void) | null = null;

  constructor(reader: SourceReader, source: Source, answers: Answers) {
    this.nodes = readNodes(reader, source, answers);
  }

  // The read's result now: pending while it runs.
  get current(): Result<Loaded> {
    return this.engine.read(this.nodes.structure);
  }

  // The question the read is on, if it is on one.
  asked(): NeedsInput | null {
    const result = this.current;
    return result.status === "failed" ? question(result.reason) : null;
  }

  // The read's settled result, once it has one (an answer's read may replace the one running). A read that is stopped first
  // settles as STOPPED.
  settled(): Promise<ReadResult> {
    const now = this.current;
    if (now.status !== "pending") return Promise.resolve(now);
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this.unsubscribe ??= this.engine.subscribe(this.nodes.structure, (result) => {
        if (result.status !== "pending") this.release(result);
      });
    });
  }

  // Ends the subscription and settles every waiting caller with the result.
  private release(result: ReadResult): void {
    const callers = this.waiting.splice(0);
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const resolve of callers) resolve(result);
  }

  setAnswers(answers: Answers): void {
    this.engine.set(this.nodes.answers, answers);
  }

  get signal(): AbortSignal {
    return this.abort.signal;
  }

  // Aborts the run, releases the paused read, and settles the callers waiting on it as STOPPED.
  stop(): void {
    this.engine.dispose();
    this.abort.abort();
    this.release(STOPPED);
  }
}
