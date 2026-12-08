// V8 coverage of one browser test: its pages (Playwright's page.coverage) and the web workers those pages start (the
// motion worker, the bake worker, the parse pool) and the workers those workers start (the parse pool and the bake worker
// are started by the motion worker), which Playwright does not cover. Chromium only. It runs when GEMMY_COVERAGE=1
// (docs/testing.md "Coverage"); e2e/support/test.ts turns it on for every test.
//
// A worker is reached through the page's own CDP session: Target.setAutoAttach (flattened off) makes Chromium attach each
// worker as a child target, and Target.sendMessageToTarget carries its messages. Each worker gets the same setAutoAttach on
// its own session, so the workers it starts attach too, one level down each. Playwright's CDPSession sends only on its own
// session id, so a flattened child session cannot be addressed from here: a message to a nested worker is wrapped in one
// sendMessageToTarget per level. A worker starts paused (waitForDebuggerOnStart), so its coverage is enabled before its
// first line runs; the pause is released right after.
//
// A worker that ends another one (the motion worker ends its parse workers when a read ends) is taken first: TERMINATE_HOOK
// makes that worker log the request and wait for the take's acknowledgement before it ends the other. Each take resets
// the counters, so the takes of one worker script are summed here, and a worker's data is taken when it is ended or when
// its page closes or the test ends (deepest workers first). Per test, the entries go to web/coverage/e2e-raw/, where
// web/coverage-report.mjs merges them.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type BrowserContext, type CDPSession, type Page, type TestInfo } from "@playwright/test";

export const RAW_DIR = path.resolve(__dirname, "../../coverage/e2e-raw");
// A script's source text is stored once, under its hash: the viewer's bundles are megabytes, and every test loads them.
const SOURCE_DIR = path.join(RAW_DIR, "sources");

// A V8 script coverage entry as Playwright's page.coverage returns it, with the script's source text (a worker's
// entries get their source from Debugger.getScriptSource).
export interface ScriptCoverage {
  url: string;
  scriptId: string;
  source?: string;
  functions: unknown[];
}

// The entry as a test file stores it: the source is replaced by the hash of its stored text (sources/<hash>.js).
interface StoredScript extends Omit<ScriptCoverage, "source"> {
  sourceHash: string;
}

// A function and its ranges as V8 reports them in a precise take.
interface RawRange {
  startOffset: number;
  endOffset: number;
  count: number;
}
interface RawFunction {
  functionName: string;
  isBlockCoverage: boolean;
  ranges: RawRange[];
}
interface RawScript {
  url: string;
  scriptId: string;
  functions: RawFunction[];
}

// One worker script's counts, summed over the takes of that worker (keyed by function and range offsets, which a script's
// takes share).
interface WorkerScript {
  url: string;
  source: string;
  functions: Map<string, { functionName: string; isBlockCoverage: boolean; ranges: Map<string, RawRange> }>;
}

// How long one message to a worker may take. A worker that does not answer (it was terminated) ends its take, so the
// test does not wait on it.
const REPLY_MS = 10_000;

// A worker the page starts, or one a worker starts. `path` holds the session ids from the page's session down to it:
// [worker] for a worker of the page, [worker, nested] for a worker that worker started.
interface Worker {
  page: Page;
  path: string[];
}

interface Reply {
  id: number;
  result?: unknown;
  error?: { message: string };
}

interface AttachedEvent {
  sessionId: string;
  targetInfo: { type: string };
  waitingForDebugger: boolean;
}

// A message a target sends up its session: a reply to a command (it has an id), or an event. A target relays the events of
// its own workers as Target.receivedMessageFromTarget, so a nested message is the same message one level down.
interface Event {
  id?: number;
  method?: string;
  params?: {
    sessionId?: string;
    message?: string;
    type?: string;
    args?: { value?: unknown }[];
  } & Partial<AttachedEvent>;
}

// Injected into each worker when it starts (paused, before its own script runs). A worker that ends another (the motion
// worker ends its parse workers when a read ends) first logs a request for the take: the relay takes the coverage of the
// workers under it, then acknowledges the ticket, and only then the worker is ended (3 s at most, so a lost request ends
// it anyway). Runs only under GEMMY_COVERAGE=1.
const TERMINATE_HOOK = `(() => {
  if (typeof Worker !== "function" || self.__gemmyHooked) return;
  self.__gemmyHooked = true;
  const nativeTerminate = Worker.prototype.terminate;
  let tickets = 0;
  let acked = 0;
  self.__gemmyAck = (ticket) => { acked = Math.max(acked, ticket); };
  Worker.prototype.terminate = function terminate() {
    const ticket = ++tickets;
    console.debug("gemmy-before-terminate", ticket);
    const deadline = Date.now() + 3000;
    const end = () => {
      if (acked >= ticket || Date.now() > deadline) nativeTerminate.call(this);
      else setTimeout(end, 1);
    };
    end();
  };
})();`;

export class TestCoverage {
  private readonly pages: Page[] = [];
  private readonly taken = new Set<Page>();
  private readonly workers: Worker[] = [];
  private readonly sessions = new Map<Page, CDPSession>();
  private readonly replies = new Map<number, (reply: Reply) => void>();
  private readonly scripts: ScriptCoverage[] = [];
  private readonly workerScripts = new Map<string, WorkerScript>();
  private readonly contexts = new Set<BrowserContext>();
  private nextId = 1;

  // Covers every page of a context, the pages it has and the ones it opens later. A context the test closes is taken
  // first, as its pages are.
  async trackContext(context: BrowserContext): Promise<void> {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    context.on("page", (page) => void this.trackPage(page));
    for (const page of context.pages()) await this.trackPage(page);
    const close = context.close.bind(context);
    context.close = async (options) => {
      for (const page of context.pages()) await this.snapshot(page);
      return close(options);
    };
  }

  // Starts the coverage of a page: its JS coverage, and the auto-attach that reaches its workers. Called for every page of
  // the context, before the page navigates, so the first document and its workers are covered.
  private async trackPage(page: Page): Promise<void> {
    if (this.pages.includes(page)) return;
    this.pages.push(page);
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const cdp = await page.context().newCDPSession(page);
    this.sessions.set(page, cdp);
    cdp.on("Target.attachedToTarget", (event: AttachedEvent) => void this.attached(page, [], event));
    cdp.on("Target.receivedMessageFromTarget", (event: { sessionId: string; message: string }) =>
      this.fromTarget(page, [event.sessionId], event.message),
    );
    cdp.on("Target.detachedFromTarget", (event: { sessionId: string }) => this.detached(event.sessionId));
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
    // A page the test closes loses its coverage with it: the close takes it first.
    const close = page.close.bind(page);
    page.close = async (options) => {
      await this.snapshot(page);
      return close(options);
    };
  }

  // Takes every page not taken yet, then writes the test's entries to RAW_DIR. Called in the context fixture's teardown,
  // while the context is still open.
  async finish(testInfo: TestInfo): Promise<void> {
    for (const page of this.pages) await this.snapshot(page);
    const all: ScriptCoverage[] = [...this.scripts, ...this.workerEntries()];
    if (all.length === 0) return;
    fs.mkdirSync(SOURCE_DIR, { recursive: true });
    const entries: StoredScript[] = all.map(({ source = "", ...script }) => {
      const sourceHash = createHash("sha1").update(source).digest("hex");
      const file = path.join(SOURCE_DIR, `${sourceHash}.js`);
      if (!fs.existsSync(file)) fs.writeFileSync(file, source);
      return { ...script, sourceHash };
    });
    const name = [testInfo.project.name, testInfo.testId, `r${testInfo.retry}`].join("-").replace(/[^\w.-]+/g, "_");
    const file = path.join(RAW_DIR, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify({ test: testInfo.titlePath.join(" > "), entries }));
  }

  // The page's JS coverage, then the coverage of its workers (deepest first, while their parents still run), taken once.
  private async snapshot(page: Page): Promise<void> {
    if (this.taken.has(page)) return;
    this.taken.add(page);
    try {
      this.scripts.push(...((await page.coverage.stopJSCoverage()) as ScriptCoverage[]));
    } catch {
      // The page is gone: nothing to take.
    }
    const own = this.workers.filter((w) => w.page === page).sort((a, b) => b.path.length - a.path.length);
    for (const worker of own) await this.takeWorker(page, worker.path);
  }

  // A worker (of the page or of a worker): enable its coverage, install the terminate hook, let it auto-attach its own
  // workers paused, then let it run.
  private async attached(page: Page, parent: string[], event: AttachedEvent): Promise<void> {
    const target = [...parent, event.sessionId];
    try {
      if (event.targetInfo.type === "worker" || event.targetInfo.type === "shared_worker") {
        this.workers.push({ page, path: target });
        await this.request(page, target, "Debugger.enable");
        await this.request(page, target, "Profiler.enable");
        await this.request(page, target, "Profiler.startPreciseCoverage", { callCount: true, detailed: true });
        await this.request(page, target, "Runtime.enable");
        await this.request(page, target, "Runtime.evaluate", { expression: TERMINATE_HOOK });
        await this.request(page, target, "Target.setAutoAttach", {
          autoAttach: true,
          waitForDebuggerOnStart: true,
          flatten: false,
        });
      }
    } catch {
      // The worker ended during its setup (its coverage is lost, as the test's other lost coverage is). A worker that
      // waits for the debugger is still released below, or it would never run.
    } finally {
      if (event.waitingForDebugger) await this.request(page, target, "Runtime.runIfWaitingForDebugger").catch(() => {});
    }
  }

  // Takes the counts of one worker and adds them to its scripts' sums. A script's source is read once.
  private async takeWorker(page: Page, target: string[]): Promise<void> {
    try {
      const { result } = (await this.request(page, target, "Profiler.takePreciseCoverage")) as { result: RawScript[] };
      for (const script of result) {
        const key = `${target.join("/")}#${script.scriptId}`;
        let merged = this.workerScripts.get(key);
        if (merged === undefined) {
          const { scriptSource } = (await this.request(page, target, "Debugger.getScriptSource", {
            scriptId: script.scriptId,
          })) as { scriptSource: string };
          merged = { url: script.url, source: scriptSource, functions: new Map() };
          this.workerScripts.set(key, merged);
        }
        addTake(merged, script);
      }
    } catch {
      // The worker ended before its take: its coverage is lost, as the test's other lost coverage is.
    }
  }

  // The summed worker scripts as V8 entries, with the scripts of the pages.
  private workerEntries(): ScriptCoverage[] {
    return [...this.workerScripts.entries()].map(([key, script]) => ({
      url: script.url,
      scriptId: key,
      source: script.source,
      functions: [...script.functions.values()].map((fn) => ({ ...fn, ranges: [...fn.ranges.values()] })),
    }));
  }

  // The coverage a worker's terminate asked for: the takes of every worker under the one that asks (its nested workers,
  // the parse workers the pool is ending), then the acknowledgement that lets the terminate go on.
  private async takeBeforeTerminate(page: Page, asker: string[], ticket: number): Promise<void> {
    const under = this.workers
      .filter((w) => w.page === page && w.path.length > asker.length && asker.every((id, i) => w.path[i] === id))
      .sort((a, b) => b.path.length - a.path.length);
    for (const worker of under) await this.takeWorker(page, worker.path);
    await this.request(page, asker, "Runtime.evaluate", { expression: `self.__gemmyAck(${ticket})` }).catch(() => {});
  }

  // Sends a command to the target at the end of `target` and resolves with its reply's result. Each level above it is a
  // Target.sendMessageToTarget that its parent relays down; only the innermost message's id is awaited.
  private request(page: Page, target: string[], method: string, params: object = {}): Promise<unknown> {
    const id = this.nextId++;
    let message: object = { id, method, params };
    for (let level = target.length - 2; level >= 0; level--) {
      message = {
        id: this.nextId++,
        method: "Target.sendMessageToTarget",
        params: { sessionId: target[level + 1], message: JSON.stringify(message) },
      };
    }
    const cdp = this.sessions.get(page);
    return new Promise((resolve, reject) => {
      if (cdp === undefined) return reject(new Error(`${method}: the page has no session`));
      const timer = setTimeout(() => {
        this.replies.delete(id);
        reject(new Error(`${method} got no reply`));
      }, REPLY_MS);
      this.replies.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.error !== undefined) reject(new Error(`${method}: ${reply.error.message}`));
        else resolve(reply.result);
      });
      cdp
        .send("Target.sendMessageToTarget", { sessionId: target[0], message: JSON.stringify(message) })
        .catch((error: Error) => {
          clearTimeout(timer);
          this.replies.delete(id);
          reject(error);
        });
    });
  }

  // A message that came up from the target at `from`: a reply (resolved by its id), or an event. A nested message is the
  // relayed one, read at the next level down.
  private fromTarget(page: Page, from: string[], text: string): void {
    const message = JSON.parse(text) as Event;
    if (message.id !== undefined) {
      const answer = this.replies.get(message.id);
      if (answer === undefined) return;
      this.replies.delete(message.id);
      answer(message as Reply);
      return;
    }
    const params = message.params;
    if (params === undefined) return;
    if (message.method === "Target.receivedMessageFromTarget" && params.sessionId && params.message !== undefined) {
      this.fromTarget(page, [...from, params.sessionId], params.message);
    } else if (message.method === "Target.attachedToTarget" && params.sessionId) {
      void this.attached(page, from, params as AttachedEvent);
    } else if (message.method === "Target.detachedFromTarget" && params.sessionId) {
      this.detached(params.sessionId);
    } else if (message.method === "Runtime.consoleAPICalled") {
      const [tag, ticket] = params.args ?? [];
      if (tag?.value === "gemmy-before-terminate" && typeof ticket?.value === "number")
        void this.takeBeforeTerminate(page, from, ticket.value);
    }
  }

  // A worker that ends drops its pending messages: their replies never come, so each waiting take fails at its deadline.
  private detached(sessionId: string): void {
    const index = this.workers.findIndex((w) => w.path.at(-1) === sessionId);
    if (index >= 0) this.workers.splice(index, 1);
  }
}

// Adds one take's counts to a script's sums: a range's count is the take's delta, so the takes add up to the total.
function addTake(merged: WorkerScript, script: RawScript): void {
  for (const fn of script.functions) {
    const first = fn.ranges[0];
    if (first === undefined) continue;
    const key = `${fn.functionName}:${first.startOffset}:${first.endOffset}`;
    let entry = merged.functions.get(key);
    if (entry === undefined) {
      entry = { functionName: fn.functionName, isBlockCoverage: fn.isBlockCoverage, ranges: new Map() };
      merged.functions.set(key, entry);
    }
    for (const range of fn.ranges) {
      const rangeKey = `${range.startOffset}:${range.endOffset}`;
      const sum = entry.ranges.get(rangeKey);
      if (sum === undefined) entry.ranges.set(rangeKey, { ...range });
      else sum.count += range.count;
    }
  }
}
