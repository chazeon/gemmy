import { type Worker } from "node:worker_threads";
import { type PageRun } from "@/app/tab/trajectory-run";
import { rangeTransfers } from "@/build/motion/column-delta";
import { RANGE_COLLECTIONS, type RunRange } from "@/build/motion/run-protocol";
import { frameViews } from "@/build/motion/transfer";
import { type DrawingBatch, drawingViews } from "@/build/trajectory/drawing-frames";
import { type Frame } from "@/core/model/frames";
import { exactView } from "../test/support/exact-inspect";

interface CoordinateOwner {
  batches: Map<number, DrawingBatch>;
  checkpoints: Map<number, DrawingBatch>;
  recent: Map<number, Frame>;
  native: Map<number, Frame>;
}

const bytesOf = (views: ArrayBufferView[]) =>
  [...new Set(views.map(({ buffer }) => buffer))].reduce((sum, buffer) => sum + buffer.byteLength, 0);

export function trackOwnership() {
  const received = new Map<RunRange, number>();
  return {
    receive(range: RunRange) {
      received.set(range, rangeBytes(range));
    },
    install(range: RunRange) {
      received.delete(range);
    },
    page(page: PageRun, stage: string) {
      const { store, layout } = page.publication!;
      const coordinates = store.frames as unknown as CoordinateOwner;
      const drawing = new Set([...coordinates.batches.values(), ...coordinates.checkpoints.values()]);
      const records = exactView(store);
      const collections = [
        records.points,
        records.topologies,
        records.atoms,
        records.bonds,
        records.polyhedra,
        records.clusters,
        records.arrows,
      ];
      console.log(
        JSON.stringify({
          name: "page owners",
          stage,
          drawingBytes: bytesOf([...drawing].flatMap(({ packet }) => drawingViews(packet))),
          drawingScratchBytes: bytesOf(frameViews([...coordinates.recent.values()])),
          nativeBytes: bytesOf(frameViews([...coordinates.native.values()])),
          pagePendingBytesCharged: [...received.values()].reduce((sum, bytes) => sum + bytes, 0),
          records: collections.reduce((sum, table) => sum + table.length, 0),
          spans: collections.reduce(
            (sum, table) => sum + table.reduce((n, record) => n + record.segments.length, 0),
            0,
          ),
          ownedSlots: layout.slots.length,
        }),
      );
    },
  };
}

export async function logWorkerOwners(workers: Set<Worker>): Promise<void> {
  const samples = await Promise.all(
    [...workers].map(async (worker) => {
      const { port1, port2 } = new MessageChannel();
      const wasm = new Promise<number>((resolve) => {
        port1.onmessage = ({ data }) => {
          port1.close();
          resolve(data);
        };
      });
      worker.postMessage({ kind: "bench-wasm", port: port2 }, [port2]);
      const [bytes, heap] = await Promise.all([wasm, worker.getHeapStatistics()]);
      return { bytes, heap };
    }),
  );
  console.log(
    JSON.stringify({
      name: "settled worker owners",
      workers: samples.length,
      wasmLanes: samples.filter(({ bytes }) => bytes > 0).length,
      wasmBackingBytes: samples.reduce((sum, { bytes }) => sum + bytes, 0),
      usedHeapBytes: samples.reduce((sum, { heap }) => sum + heap.used_heap_size, 0),
      externalBytes: samples.reduce((sum, { heap }) => sum + heap.external_memory, 0),
    }),
  );
}

function rangeBytes({ delta }: RunRange): number {
  let bytes = rangeTransfers(delta).reduce((total, buffer) => total + buffer.byteLength, 0);
  for (const name of RANGE_COLLECTIONS) {
    const table = delta[name];
    bytes += 128 * table.records.length + 256 * table.definitions.length + 160 * (table.paint?.definitions.length ?? 0);
  }
  for (const [, , { faces }] of delta.topologies.definitions) bytes += faces.length * 48;
  return bytes;
}
