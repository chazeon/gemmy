// biome-ignore-all lint/complexity/useLiteralKeys: Diagnostics inspect the producer without exporting its internals.
import {
  END,
  FIRST,
  LAST,
  NEXT,
  RECORD_WIDTH,
  type SegmentStore,
  type SegmentValue,
  SPAN_WIDTH,
  START,
  VARIANT,
} from "@/build/engine/interval-segments";
import { type RunSegment, type SegmentRun } from "@/build/engine/run-types";
import { type RecordDelta, type SegmentWrite } from "./run-delta";

// The object projection remembers the last span it sent for each record.
interface Fold {
  first: number;
  last: number;
  end: number;
}

const folded = new WeakMap<object, Fold[]>();

export function openKeys<Statics extends object, Payload, Facts>(
  store: SegmentStore<Statics, Payload, Facts>,
): Set<string> {
  const keys = new Set<string>();
  for (let id = 0; id < store["sourceIds"].length; id++) {
    if (store["log"][store["state"][id * RECORD_WIDTH + LAST] + END] === 0)
      keys.add(store["output"].describe(store["sourceIds"][id]).key);
  }
  return keys;
}

// Send the old tail if it changed and the spans that followed it. Each closed span is then owned by the consumer.
export function drain<Statics extends object, Payload, Facts>(
  store: SegmentStore<Statics, Payload, Facts>,
): RecordDelta<{ key: string; segments: RunSegment<Payload>[] } & Statics>[] {
  const out: RecordDelta<{ key: string; segments: RunSegment<Payload>[] } & Statics>[] = [];
  const tails = folded.get(store) ?? [];
  folded.set(store, tails);
  for (let id = 0; id < store["sourceIds"].length; id++) {
    const last = store["state"][id * RECORD_WIDTH + LAST];
    const prior = tails[id];
    if (prior?.last === last && prior.end === store["log"][last + END]) continue;
    const { key, statics } = store["output"].describe(store["sourceIds"][id]);
    const writes: SegmentWrite<Payload>[] = [];
    tails[id] = fold(store, id, { prior, writes });
    out.push({ record: { key, ...statics }, isNew: prior === undefined, writes } as (typeof out)[number]);
  }
  return out;
}

function fold<Statics extends object, Payload, Facts>(
  store: SegmentStore<Statics, Payload, Facts>,
  id: number,
  { prior, writes }: { prior?: Fold; writes?: SegmentWrite<Payload>[] } = {},
): Fold {
  const log = store["log"];
  const source = store["sourceIds"][id];
  let last = prior?.last ?? store["state"][id * RECORD_WIDTH + FIRST];
  let first = prior?.first ?? last;
  for (let next = log[last + NEXT]; next !== 0; next = log[next + NEXT]) {
    const lengthChanged =
      store["output"].preserveLength &&
      store["firstLengths"][first / SPAN_WIDTH] !== store["firstLengths"][next / SPAN_WIDTH];
    if (
      log[last + END] !== log[next + START] ||
      lengthChanged ||
      !store["samePayload"](log[last + VARIANT], log[next + VARIANT])
    ) {
      if (writes !== undefined)
        writes.push({ ...span(store, first, log[last + END]), payload: store["payload"](log[last + VARIANT], source) });
      first = next;
    }
    last = next;
  }
  if (writes !== undefined)
    writes.push({
      ...span(store, first, log[last + END] || null),
      payload: store["payload"](log[last + VARIANT], source),
    });
  return { first, last, end: log[last + END] };
}

export function records<Statics extends object, Payload, Facts>(
  store: SegmentStore<Statics, Payload, Facts>,
  count: number,
): {
  key: string;
  statics: Statics;
  segments: { run: SegmentRun; payload: Payload; facts: Facts }[];
}[] {
  return store["sourceIds"].map((sourceId, id) => {
    const segments: ReturnType<typeof records<Statics, Payload, Facts>>[number]["segments"] = [];
    for (let at = store["state"][id * RECORD_WIDTH + FIRST]; at !== 0; at = store["log"][at + NEXT]) {
      const variant = store["log"][at + VARIANT];
      segments.push({
        run: span(store, at, store["log"][at + END] || count),
        payload: store["payload"](variant, sourceId),
        facts: store["fact"](variant),
      });
    }
    return { ...store["output"].describe(store["sourceIds"][id]), segments };
  });
}

export function repaint<Statics extends object, Payload, Facts>(
  store: SegmentStore<Statics, Payload, Facts>,
  paint: (value: SegmentValue<Facts>) => Partial<Payload> | null,
): void {
  store["variants"].forEach((variant, id) => {
    store["looks"][id] = paint(variant);
  });
  folded.set(
    store,
    store["sourceIds"].map((_, id) => fold(store, id)),
  );
}

function span<Statics extends object, Payload, Facts>(
  store: SegmentStore<Statics, Payload, Facts>,
  first: number,
  end: number | null,
): SegmentRun {
  const start = store["log"][first + START];
  return store["output"].measure === undefined
    ? { start, end }
    : { start, end, firstLength: store["firstLengths"][first / SPAN_WIDTH] };
}
