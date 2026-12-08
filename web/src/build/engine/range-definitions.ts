import { type DefinitionBatch } from "@/build/motion/run-protocol";

function hashText(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

// Assigns lane-local IDs and writes each definition on first use.
export class DefinitionIds {
  private readonly ids = new Map<string, number>();

  batch<T>(): DefinitionBatch<T> {
    return { first: this.ids.size, hashes: [], values: [] };
  }

  id<T>(key: string | null, value: T, added: DefinitionBatch<T>): number {
    if (key === null) return added.values.push(value) - 1;
    const known = this.ids.get(key);
    if (known !== undefined) return known;
    const id = this.ids.size;
    this.ids.set(key, id);
    added.hashes.push(hashText(key));
    added.values.push(value);
    return id;
  }
}
