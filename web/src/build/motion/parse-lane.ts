import {
  type CompileDispatch,
  type CompileNotice,
  type CompileReply,
  type CompileSetup,
  type LaneWork,
  RangeInstallError,
  requestTransfers,
} from "./compile-pool";
import { type ParseReply, type ParseRequest, type ParseStart } from "./pool-protocol";
import { sendRows } from "./row-port";

// The name the parse workers are started with (entry.ts runs the parse worker under it).
export const PARSE_WORKER_NAME = "gemmy-parse";

export interface PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: ParseRequest | ParseStart): void;
  terminate(): void;
  compile?(setup: CompileSetup, request: LaneWork, dispatch: CompileDispatch): Promise<CompileReply>;
}

export type SpawnWorker = () => PoolWorker;
export type Connect = (port: MessagePort) => () => void;

export function spawnParseWorker(connect?: Connect, warm?: MessagePort) {
  const native =
    warm === undefined ? new Worker(import.meta.url, { type: "module", name: PARSE_WORKER_NAME }) : undefined;
  const worker = warm ?? native!;
  let disconnect: ReturnType<Connect> | undefined;
  if (connect !== undefined) {
    const { port1, port2 } = new MessageChannel();
    disconnect = connect(port1);
    worker.postMessage({ kind: "compile-port", port: port2 }, [port2]);
  }
  let compileSetup: CompileSetup | undefined;
  let compiled: { resolve(reply: CompileReply): void; reject(error: Error): void; dispatch: CompileDispatch } | null =
    null;
  const adapter = {
    fail,
    onmessage: null as PoolWorker["onmessage"],
    onerror: null as PoolWorker["onerror"],
    postMessage: (message: ParseRequest | ParseStart) => worker.postMessage(message),
    terminate() {
      native?.terminate();
      warm?.postMessage({ kind: "stop" });
      warm?.close();
      disconnect?.();
    },
    compile: (setup: CompileSetup, request: LaneWork, dispatch: CompileDispatch) => {
      const { signal, preview } = dispatch;
      const tags = connect === undefined && preview === undefined ? undefined : dispatch.tags;
      return new Promise<CompileReply>((resolve, reject) => {
        const pipe =
          "input" in request && !Array.isArray(request.input.rows)
            ? sendRows(request.input.rows, signal, request.input.focused)
            : undefined;
        const work =
          pipe === undefined
            ? (request as Parameters<typeof requestTransfers>[0])
            : {
                input: { ...(request as Extract<LaneWork, { input: unknown }>).input, rows: pipe.port },
              };
        compiled = {
          resolve: (reply) => {
            pipe?.close();
            resolve(reply);
          },
          reject: (error) => {
            pipe?.close();
            reject(error);
          },
          dispatch,
        };
        if (compileSetup !== setup) {
          worker.postMessage({ kind: "compile-start", setup });
          compileSetup = setup;
        }
        const transfers = requestTransfers(work);
        if (preview !== undefined) transfers.push(preview);
        worker.postMessage({ kind: "compile", ...work, tags, preview }, transfers);
      });
    },
  };
  const credits = new Map<number, (accepted?: boolean) => void>();
  const releaseCredits = () => {
    for (const release of credits.values()) release();
    credits.clear();
  };
  // A grant reserves one delivery slot until the page reports installation or the lane fails.
  function grant(notice: Extract<CompileNotice, { kind: "compile-ready" }>): void {
    const { signal, delivery, produced } = compiled!.dispatch;
    const { id, from, to } = notice;
    delivery!.offer(notice, signal, (installed) => {
      if (installed !== null)
        credits.set(id, (accepted) => {
          installed();
          if (accepted && !signal.aborted) produced?.(to - from);
        });
      worker.postMessage({ kind: "compile-publish", id, accepted: installed !== null });
    });
  }

  function installed(notice: Extract<CompileNotice, { kind: "compile-installed" }>): void {
    const { id, error } = notice;
    if (error !== undefined) {
      compiled!.reject(new RangeInstallError(error));
      releaseCredits();
    } else {
      credits.get(id)!(true);
      credits.delete(id);
      const { dispatch } = compiled!;
      dispatch.firstInstalled?.();
      dispatch.firstInstalled = undefined;
    }
  }

  worker.onmessage = (event: MessageEvent<ParseReply | CompileNotice>) => {
    const notice = event.data;
    if (notice.kind === "compile-ready") return grant(notice);
    if (notice.kind === "compile-installed") return installed(notice);
    if (notice.kind !== "compiled") return adapter.onmessage?.(event as MessageEvent<ParseReply>);
    const { reply } = notice;
    const waiting = compiled!;
    compiled = null;
    if ("error" in reply) {
      releaseCredits();
      waiting.reject(new Error(reply.error));
    } else waiting.resolve(reply);
  };
  function fail(event: ErrorEvent): void {
    releaseCredits();
    compiled?.reject(new Error(event.message));
    compiled = null;
    adapter.onerror?.(event);
  }
  if (native !== undefined) native.onerror = fail;
  return adapter;
}
