// Owns the unread tail of an inflate chunk while successive decode batches consume the stream.
export class GzipCursor {
  private tail = new Uint8Array(0);

  constructor(
    private readonly chunks: AsyncGenerator<Uint8Array>,
    private offset: number,
    private readonly signal?: AbortSignal,
  ) {}

  async read(from: number, to: number): Promise<Uint8Array> {
    this.signal?.throwIfAborted();
    const bytes = new Uint8Array(to - from);
    while (this.offset < to) {
      if (this.tail.length === 0) {
        const next = await this.chunks.next();
        this.signal?.throwIfAborted();
        if (next.done) throw new Error("Gzip replay ended before the requested frame.");
        this.tail = next.value;
      }
      const end = Math.min(to, this.offset + this.tail.length);
      const keep = Math.max(from, this.offset);
      if (keep < end) bytes.set(this.tail.subarray(keep - this.offset, end - this.offset), keep - from);
      this.tail = this.tail.subarray(end - this.offset);
      this.offset = end;
    }
    return bytes;
  }

  async close(): Promise<void> {
    await this.chunks.return(undefined);
  }
}
