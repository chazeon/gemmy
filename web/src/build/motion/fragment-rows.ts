import { type PreparedFrame } from "@/build/engine/run";
import { candidateTransfers } from "./compile-pool";

interface Search {
  readonly cancel: AbortController;
  readonly first: number;
  readonly last: number;
  readers: number;
  pending: boolean;
}

type FindRows = (first: number, last: number, signal: AbortSignal) => Promise<PreparedFrame[]>;

interface Row {
  ready: Promise<PreparedFrame>;
  readers: number;
  retained: boolean;
  bytes: number;
  search?: Search;
}

// Shares prepared rows within a byte budget. The last reader can transfer a row after its cache entry is released.
export class FragmentRows {
  private readonly rows = new Map<number, Row>();
  private bytes = 0;

  constructor(
    head: PreparedFrame,
    private readonly budget: number,
  ) {
    this.add({ first: 0, last: 1 }, Promise.resolve([head]));
  }

  private add(
    { first, last }: { first: number; last: number },
    searched: Promise<PreparedFrame[]>,
    search?: Search,
  ): void {
    for (let k = first; k < last; k++) {
      const entry: Row = {
        ready: searched.then((rows) => this.retain(k, entry, rows[k - first])),
        readers: 0,
        retained: true,
        bytes: 0,
        search,
      };
      void entry.ready.catch(() => {});
      this.rows.set(k, entry);
    }
  }

  async take(
    { first, last }: { first: number; last: number },
    find: FindRows,
    signal: AbortSignal,
  ): Promise<PreparedFrame[]> {
    signal.throwIfAborted();
    const entries: Row[] = [];
    for (let k = first; k < last; k++) {
      if (!this.rows.has(k)) {
        let end = k + 1;
        while (end < Math.min(last, k + 64) && !this.rows.has(end)) end++;
        this.start(k, end, find);
      }
      const entry = this.rows.get(k)!;
      entry.readers++;
      if (entry.search !== undefined) entry.search.readers++;
      entries.push(entry);
    }
    let abort!: () => void;
    const canceled = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
    });
    signal.addEventListener("abort", abort, { once: true });
    try {
      const ready = await Promise.race([Promise.all(entries.map(({ ready }) => ready)), canceled]);
      return ready.map((row, i) => {
        const entry = entries[i];
        return entry.retained || entry.readers > 1 ? structuredClone(row) : row;
      });
    } finally {
      signal.removeEventListener("abort", abort);
      for (const entry of entries) this.releaseReader(entry);
    }
  }

  private start(first: number, last: number, find: FindRows): void {
    const search = { cancel: new AbortController(), first, last, readers: 0, pending: true };
    const searched = find(first, last, search.cancel.signal).then(
      (rows) => {
        search.pending = false;
        return rows;
      },
      (error) => {
        search.pending = false;
        this.discardSearch(search);
        throw error;
      },
    );
    this.add(search, searched, search);
  }

  private releaseReader(entry: Row): void {
    entry.readers--;
    const { search } = entry;
    if (search === undefined || --search.readers !== 0 || !search.pending) return;
    this.discardSearch(search);
    search.cancel.abort();
  }

  private discardSearch(search: Search): void {
    for (let k = search.first; k < search.last; k++) {
      const row = this.rows.get(k);
      if (row?.search === search) this.drop(k, row);
    }
  }

  release(before: number, needed: readonly { from: number; to: number }[] = []): void {
    for (const [k, row] of this.rows) {
      if (k < before && !needed.some(({ from, to }) => from <= k && k < to)) this.drop(k, row);
    }
  }

  private retain(k: number, entry: Row, row: PreparedFrame): PreparedFrame {
    if (!entry.retained) return row;
    const bytes = candidateTransfers([row]).reduce((sum, buffer) => sum + buffer.byteLength, 0);
    if (this.bytes + bytes > this.budget) this.drop(k, entry);
    else {
      entry.bytes = bytes;
      this.bytes += bytes;
    }
    return row;
  }

  private drop(k: number, row: Row): void {
    row.retained = false;
    this.bytes -= row.bytes;
    this.rows.delete(k);
  }
}
