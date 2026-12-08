import { errorText } from "@/core/errors";
import { createDecoder } from "@/read/structure/decode";
import { initStructureReader } from "@/read/structure/fastatoms";
import { type Decoder } from "@/read/structure/read-types";
import { rangeTransfers, tagRange } from "./column-delta";
import {
  type CompileMessage,
  type CompileNotice,
  type CompileReply,
  type CompileSetup,
  candidateTransfers,
  compileInline,
  compileProvisional,
  searchSlice,
} from "./compile-pool";
import { type ParseParts, parseBatch } from "./parse-batch";
import { type ParseReply, type ParseRequest, type ParseStart } from "./pool-protocol";
import { PIECE_RESERVATION_BYTES } from "./range-delivery";
import { receiveRows } from "./row-port";
import { type RangeInstallResult, type RunRange } from "./run-protocol";
import { frameViews, transferList } from "./transfer";

export interface ParseWorkerScope {
  onmessage: ((event: MessageEvent<ParseRequest | ParseStart | CompileMessage | { kind: "stop" }>) => void) | null;
  postMessage(message: ParseReply | CompileNotice, transfer: Transferable[]): void;
}

export function runParseWorker(scope: ParseWorkerScope): void {
  // Each parse waits for its decoder to open.
  let parts: Promise<ParseParts> | null = null;
  let compileSetup: CompileSetup;
  let page: MessagePort;
  let waiting: (accepted: boolean) => void;
  const inFlight = new Set<number>();
  let settled = false;
  let nextPiece = 0;
  const done = (reply: CompileReply, transfer: Transferable[] = []) =>
    scope.postMessage({ kind: "compiled", reply }, transfer);

  const deliver = (piece: RunRange, id: number) => {
    inFlight.add(id);
    page.postMessage({ ...piece, delivery: id }, rangeTransfers(piece.delta));
  };
  const complete = () => {
    if (settled && inFlight.size === 0) done({ delivered: true });
  };

  scope.onmessage = (event) => {
    const message = event.data;
    if (message.kind === "stop") return close();
    if (message.kind === "compile-start") {
      compileSetup = message.setup;
      return;
    }
    if (message.kind === "compile-port") {
      page = message.port;
      page.onmessage = ({ data: { id, error } }: MessageEvent<RangeInstallResult>) => {
        scope.postMessage({ kind: "compile-installed", id, error }, []);
        if (error !== undefined) return;
        inFlight.delete(id);
        complete();
      };
      return;
    }
    if (message.kind === "compile-publish") {
      waiting(message.accepted);
      return;
    }
    if (message.kind === "compile") {
      const setup = compileSetup;
      const compile = async () => {
        if ("slice" in message) {
          await initStructureReader();
          if (message.provisional) {
            const range = await compileProvisional(setup, message.slice);
            const transfers = rangeTransfers(range.delta);
            if (message.preview === undefined) done({ range }, transfers);
            else {
              message.preview.postMessage({ ...tagRange(range, message.tags!), kind: "run-provisional" }, transfers);
              message.preview.close();
              done({ delivered: true });
            }
            return;
          }
          const rows = await searchSlice(setup, message.slice);
          done({ rows }, candidateTransfers(rows));
          return;
        }
        const {
          input: { rows, ...range },
          tags: revision,
        } = message;
        const request = {
          setup,
          input: { ...range, rows: Array.isArray(rows) ? rows : receiveRows(rows, range.focused) },
        };
        if (revision === undefined) {
          const range = await compileInline(request);
          done({ range }, rangeTransfers(range.delta));
        } else {
          settled = false;
          let id: number;
          await compileInline(request, undefined, {
            async reserve({ from, to }) {
              id = nextPiece++;
              const accepted = await new Promise<boolean>((resume) => {
                waiting = resume;
                scope.postMessage({ kind: "compile-ready", id, from, to, bytes: PIECE_RESERVATION_BYTES }, []);
              });
              if (!accepted) throw new Error("Exact publication canceled");
            },
            publish(raw) {
              deliver(tagRange(raw, revision), id);
            },
          });
          settled = true;
          complete();
        }
      };
      void compile().catch((error) => done({ error: errorText(error) }));
      return;
    }
    if (message.kind === "start") {
      const { context } = message;
      parts = initStructureReader()
        .then(() => createDecoder(message.decode))
        .then((decoder: Decoder) => ({ decoder, context }));
      return;
    }
    const started = parts;
    void (started ?? Promise.reject(new Error("a parse request came before the read's start")))
      .then((ready) => parseBatch(message, ready))
      .catch((error: unknown) => ({ kind: "refused" as const, batch: message.batch, message: String(error) }))
      .then((reply) => scope.postMessage(reply, transfersOf(reply)));
  };
}

function transfersOf(reply: ParseReply): Transferable[] {
  if (reply.kind === "refused") return [];
  const views: ArrayBufferView[] = [];
  if (reply.kind === "native") {
    const { normalized, drawing } = reply;
    views.push(drawing.positions, drawing.ranges, ...frameViews(normalized.frames), ...frameViews([normalized.last]));
    if (normalized.moved !== null) views.push(normalized.moved);
    return transferList(views);
  }
  for (const { frames } of reply.decoded.runs) {
    views.push(frames.lattice, frames.origin, frames.pbc, frames.coords);
    for (const optional of [frames.imageFlags, frames.types, frames.residueOf, frames.masses, frames.timesteps]) {
      if (optional !== null) views.push(optional);
    }
  }
  return transferList(views);
}
