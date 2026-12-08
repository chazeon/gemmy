export const PIECE_RESERVATION_BYTES = 56 * 1024 * 1024;

export interface DeliveryOffer {
  from: number;
  to: number;
  bytes: number;
}

type Waiting = DeliveryOffer & { send: (installed: (() => void) | null) => void };

// The budget covers materialization, transfer, and installation of the granted pieces.
export class RangeDelivery {
  private head = 0;
  private first: { frame: number; until: "grant" | "install" } | undefined;
  private pieces = 0;
  private bytes = 0;
  private readonly waiting: Waiting[] = [];

  constructor(private readonly budget = { pieces: 2, bytes: 2 * PIECE_RESERVATION_BYTES }) {}

  prefer(frame: number, until?: "grant" | "install"): void {
    this.head = frame;
    if (until !== undefined) this.first = { frame, until };
    this.grant();
  }

  offer(piece: DeliveryOffer, signal: AbortSignal, send: Waiting["send"]): void {
    if (signal.aborted) {
      send(null);
      return;
    }
    const entry = { ...piece, send };
    const cancel = () => {
      this.waiting.splice(this.waiting.indexOf(entry), 1);
      send(null);
    };
    entry.send = (installed) => {
      signal.removeEventListener("abort", cancel);
      send(installed);
    };
    signal.addEventListener("abort", cancel, { once: true });
    this.waiting.push(entry);
    this.grant();
  }

  private grant(): void {
    while (this.pieces < this.budget.pieces && this.waiting.length > 0) {
      const first = this.first;
      if (first?.until === "install" && this.pieces > 0) return;
      const index =
        first === undefined
          ? this.next()
          : this.waiting.findIndex(({ from, to }) => from <= first.frame && first.frame < to);
      if (index < 0) return;
      const piece = this.waiting[index];
      // One piece bigger than the byte budget may travel alone.
      if (this.pieces > 0 && this.bytes + piece.bytes > this.budget.bytes) return;
      this.waiting.splice(index, 1);
      if (first?.until === "grant") this.first = undefined;
      this.pieces++;
      this.bytes += piece.bytes;
      piece.send(() => {
        this.pieces--;
        this.bytes -= piece.bytes;
        if (first !== undefined && this.first === first) this.first = undefined;
        this.grant();
      });
    }
  }

  private next(): number {
    const distance = ({ from, to }: DeliveryOffer) =>
      from <= this.head && this.head < to ? -1 : from > this.head ? from - this.head : Infinity;
    return this.waiting.reduce((best, piece, i) => (distance(piece) < distance(this.waiting[best]) ? i : best), 0);
  }
}
