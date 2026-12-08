import { type DefinitionBatch, RANGE_COLLECTIONS, type RangeDelta } from "@/build/motion/run-protocol";
import { type RunDelta } from "./run-delta";

export function unpackRanges(): (delta: RangeDelta, publisher: number) => RunDelta {
  const publishers = new Map<number, Map<string, { records: object[]; payloads: unknown[] }>>();
  return (delta, publisher) => {
    let tables = publishers.get(publisher);
    if (tables === undefined) {
      tables = new Map();
      publishers.set(publisher, tables);
    }
    const unpacked = { ...delta };
    for (const name of RANGE_COLLECTIONS) {
      let ids = tables.get(name);
      if (ids === undefined) {
        ids = { records: [], payloads: [] };
        tables.set(name, ids);
      }
      const table = delta[name];
      addDefinitions(ids.records, table.records);
      addDefinitions(ids.payloads, table.definitions);
      Object.assign(unpacked, {
        [name]: Array.from(table.owners, (owner, index) => ({
          record: ids.records[owner],
          isNew: false,
          writes: Array.from({ length: table.offsets[index + 1] - table.offsets[index] }, (_, offset) => {
            const row = table.offsets[index] + offset;
            const firstLength = table.lengths?.[row];
            return {
              start: table.starts[row],
              end: table.ends[row] || null,
              ...(firstLength === undefined || Number.isNaN(firstLength) ? {} : { firstLength }),
              payload: ids.payloads[table.variants[row]],
            };
          }),
        })),
      });
    }
    return unpacked as unknown as RunDelta;
  };
}

function addDefinitions<T>(table: T[], { first, values }: DefinitionBatch<T>): void {
  for (const [index, value] of values.entries()) table[first + index] = value;
}
