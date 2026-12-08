import { sameValue } from "@/core/lib/same-value";

interface SharedValue {
  value: unknown;
  uses: number;
  next?: SharedValue;
}

// Owns the shared names and definitions referenced by live blocks across edits.
export class ExactNames {
  private readonly names = new Map<string, { text: string; uses: number }>();

  private readonly byHash = new Map<number, SharedValue>();

  retain<T>(hash: number, value: T): T {
    const head = this.byHash.get(hash);
    for (let entry = head; entry !== undefined; entry = entry!.next) {
      if (!sameValue(entry.value, value)) continue;
      entry.uses++;
      return entry.value as T;
    }
    this.byHash.set(hash, { value, uses: 1, next: head });
    this.visit(value, (text) => {
      const name = this.names.get(text);
      if (name === undefined) {
        this.names.set(text, { text, uses: 1 });
        return text;
      }
      name.uses++;
      return name.text;
    });
    return value;
  }

  release(hash: number, value: unknown): void {
    let entry = this.byHash.get(hash)!;
    let previous: SharedValue | undefined;
    while (entry.value !== value) {
      previous = entry;
      entry = entry.next!;
    }
    if (--entry.uses !== 0) return;
    if (previous !== undefined) previous.next = entry.next;
    else if (entry.next !== undefined) this.byHash.set(hash, entry.next);
    else this.byHash.delete(hash);
    this.visit(value, (text) => {
      if (--this.names.get(text)!.uses === 0) this.names.delete(text);
      return text;
    });
  }

  private visit(value: unknown, use: (text: string) => string): void {
    if (value === null || typeof value !== "object") return;
    const fields = value as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
      const field = fields[key];
      if (typeof field === "string") fields[key] = use(field);
      else this.visit(field, use);
    }
  }
}
