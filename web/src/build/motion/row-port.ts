import { type PreparedFrame } from "@/build/engine/run";
import { candidateTransfers } from "./compile-pool";

type Packet = { rows: PreparedFrame[] } | { end: true } | { error: unknown };

// Background lanes pull; the focused lane receives the bounded lead-in as soon as it is ready.
export function sendRows(batches: AsyncIterable<PreparedFrame[]>, signal: AbortSignal, focused = false) {
  const { port1, port2 } = new MessageChannel();
  const input = batches[Symbol.asyncIterator]();
  async function send() {
    try {
      do {
        signal.throwIfAborted();
        const next = await input.next();
        if (next.done) return port1.postMessage({ end: true } satisfies Packet);
        port1.postMessage({ rows: next.value } satisfies Packet, candidateTransfers(next.value));
      } while (focused);
    } catch (error) {
      port1.postMessage({ error } satisfies Packet);
    }
  }
  if (focused) void send();
  else port1.onmessage = () => void send();
  return {
    port: port2,
    close: () => {
      port1.close();
      void input.return?.();
    },
  };
}

export async function* receiveRows(port: MessagePort, focused?: boolean): AsyncGenerator<PreparedFrame[]> {
  const reader = new ReadableStream<Packet>({
    start(controller) {
      port.onmessage = ({ data }: MessageEvent<Packet>) => controller.enqueue(data);
    },
  }).getReader();
  try {
    for (;;) {
      if (!focused) port.postMessage(null);
      const { value: packet, done } = await reader.read();
      if (done || "end" in packet) return;
      if ("error" in packet) throw packet.error;
      yield packet.rows;
    }
  } finally {
    port.close();
    await reader.cancel();
  }
}
