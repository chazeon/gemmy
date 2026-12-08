import { Worker } from "node:worker_threads";

// Give the actual parse pool browser-shaped workers backed by Node worker threads.
const WORKER_HOST = `
const { parentPort, workerData } = require("node:worker_threads");
globalThis.name = workerData.name;
globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer);
const ready = import(workerData.entry);
parentPort.on("message", async (data) => {
  const entry = await ready;
  if (data.kind === "bench-wasm") {
    data.port.postMessage(entry.wasmBackingBytes());
    data.port.close();
    return;
  }
  globalThis.onmessage({ data });
});
`;

export function nodeWorkers(entry: string): Set<Worker> {
  const workers = new Set<Worker>();
  globalThis.Worker = class {
    private worker: Worker;
    onmessage = (_event: object) => {};
    onerror = (_event: object) => {};
    constructor(_url: string, { name }: { name: string }) {
      this.worker = new Worker(WORKER_HOST, { eval: true, workerData: { name, entry }, name });
      this.worker.on("message", (data) => this.onmessage({ data }));
      this.worker.on("error", (error) => this.onerror(error));
      workers.add(this.worker);
    }
    postMessage(value: unknown, transfer?: Parameters<Worker["postMessage"]>[1]) {
      this.worker.postMessage(value, transfer);
    }
    terminate() {
      void this.worker.terminate();
      workers.delete(this.worker);
    }
  } as unknown as typeof globalThis.Worker;
  return workers;
}
