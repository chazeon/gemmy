import { keepCenteredOf, wholeMoleculesOf } from "@/build/config/config-kind";
import {
  type CompiledRange,
  compileIndexedRange,
  type RangeInput,
  type RangeOptions,
  type RangePublication,
  rangeCandidates,
} from "@/build/engine/compile-range";
import { openIntervalStream } from "@/build/engine/interval-run";
import { NO_HISTORY, type PreparedFrame, type StreamSource } from "@/build/engine/run";
import { decodeIndexedBatches } from "@/build/trajectory/frame-replay";
import { ImageEvents } from "@/build/trajectory/image-events";
import { type IndexedFrames, type IndexedReader, nativeReplay } from "@/build/trajectory/read-replay";
import { type Frame } from "@/core/model/frames";
import { createDecoder } from "@/read/structure/decode";
import { drawingConfig } from "./drawing-config";
import { restoreAt } from "./held-restore";
import { fastatomsSearch } from "./pair-search";
import { type DeliveryOffer, type RangeDelivery } from "./range-delivery";
import { type PreviewSeed, type RunTags } from "./run-protocol";
import { frameViews, transferList } from "./transfer";

const INPUT_BATCH_FRAMES = 64;
export const REPLAY_BATCH_FRAMES = 24;

export function requestTransfers(request: LaneMessage): Transferable[] {
  if ("slice" in request) return "native" in request.slice ? transferList(frameViews(request.slice.native)) : [];
  const { rows } = request.input;
  return Array.isArray(rows) ? candidateTransfers(rows) : [rows];
}

export function candidateTransfers(rows: PreparedFrame[]): ArrayBuffer[] {
  return transferList(
    rows.flatMap(({ source, candidates: { pairs } }) =>
      [source.fractions, pairs.i, pairs.j, pairs.shift, pairs.distance].filter(({ byteLength }) => byteLength > 0),
    ),
  );
}

export interface CompileSetup {
  source: Omit<StreamSource, "search">;
  head: Frame;
  indexedReader?: IndexedReader;
  options: RangeOptions;
  held?: PreviewSeed;
}

export type CompileSlice = { frames: Frame[] } | { indexed: IndexedFrames[]; native: Frame[] };
type FragmentInput<Rows> = RangeInput & { rows: Rows };
export type CompileInput = FragmentInput<PreparedFrame[] | AsyncIterable<PreparedFrame[]>>;
type SliceWork = { slice: CompileSlice; provisional?: true };
type LaneMessage = { input: FragmentInput<PreparedFrame[] | MessagePort> } | SliceWork;
export type CompileRequest = { setup: CompileSetup; input: CompileInput };
export type LaneWork = Omit<CompileRequest, "setup"> | SliceWork;
export type CompileMessage =
  | { kind: "compile-start"; setup: CompileSetup }
  | ({ kind: "compile"; tags?: RunTags; preview?: MessagePort } & LaneMessage)
  | { kind: "compile-port"; port: MessagePort }
  | { kind: "compile-publish"; id: number; accepted: boolean };
export type CompileNotice =
  | ({ kind: "compile-ready"; id: number } & DeliveryOffer)
  | { kind: "compile-installed"; id: number; error?: string }
  | { kind: "compiled"; reply: CompileReply };

export class RangeInstallError extends Error {}

export interface CompileDispatch {
  signal: AbortSignal;
  tags?: RunTags;
  preview?: MessagePort;
  delivery?: RangeDelivery;
  first?: () => boolean;
  firstInstalled?: () => void;
  extraLane?: boolean;
  produced?: (frames: number) => void;
  publish?: (piece: CompiledRange) => void;
}

export type CompileReply =
  | { range: CompiledRange }
  | { error: string }
  | { delivered: true }
  | { rows: PreparedFrame[] };

export interface CompilePool {
  readonly lanes: number;
  readonly replacementLanes?: number;
  readonly focusLanes?: number;
  readonly drainAhead?: number;
  search(
    setup: CompileSetup,
    slice: CompileSlice,
    dispatch: Pick<CompileDispatch, "signal" | "first">,
  ): Promise<PreparedFrame[]>;
  run(setup: CompileSetup, input: CompileInput, dispatch: CompileDispatch): Promise<CompiledRange | null>;
  provisional?(setup: CompileSetup, slice: CompileSlice, dispatch: CompileDispatch): Promise<CompiledRange | undefined>;
}

export function inlineCompilation(search?: StreamSource["search"]): CompilePool {
  return {
    lanes: 1,
    search: (setup, slice, { signal }) => {
      signal.throwIfAborted();
      return searchSlice(setup, slice, search);
    },
    provisional: (setup, slice) => compileProvisional(setup, slice, search),
    async run(setup, input, { signal, publish }) {
      signal.throwIfAborted();
      await compileInline({ setup, input }, search, {
        publish(piece) {
          signal.throwIfAborted();
          publish?.(piece);
        },
      });
      return null;
    },
  };
}

export function compileInline(request: CompileRequest, search?: StreamSource["search"]): Promise<CompiledRange>;
export function compileInline(
  request: CompileRequest,
  search: StreamSource["search"] | undefined,
  publication: Pick<RangePublication, "reserve"> & Required<Pick<RangePublication, "publish">>,
): Promise<null>;
export function compileInline(
  { setup, input }: CompileRequest,
  search: StreamSource["search"] = fastatomsSearch(),
  publication: Pick<RangePublication, "publish" | "reserve"> = {},
): Promise<CompiledRange | null> {
  const { head, options } = setup;
  const source = { ...setup.source, search };
  return compileIndexedRange(
    { source, head, options },
    { ...input, batches: Array.isArray(input.rows) ? residentFrames(input.rows) : input.rows },
    {
      pieceFrames: publication.publish === undefined ? Infinity : source.config.motion.window,
      facts: options.pageMasks,
      ...publication,
    },
  );
}

// Compile one independently normalized frame with visibility resolved before it reaches the page.
export async function compileProvisional(
  { source, head, indexedReader, held }: CompileSetup,
  slice: CompileSlice,
  search: StreamSource["search"] = fastatomsSearch(),
): Promise<CompiledRange> {
  const batches = "indexed" in slice ? readFragment(slice, head, indexedReader!) : residentFrames(slice.frames);
  const { config, structure } = source;
  const useHead = keepCenteredOf(config, structure) || (config.bonds.length > 0 && wholeMoleculesOf(config, structure));
  // Hidden bond rules still connect fragments, even though assembly does not draw them.
  const geometry =
    held?.checkpoint !== undefined || (useHead && config.bonds.some((rule) => !rule.visible))
      ? drawingConfig(config)
      : config;
  for await (const [frame] of batches) {
    const from = frame.index;
    const to = from + 1;
    const { stream, header } = openIntervalStream({ ...source, config: geometry, search }, useHead ? head : frame, {
      ...NO_HISTORY,
      history: false,
      drawing: false,
      assemblyConfig: geometry === config ? undefined : config,
      standalone: true,
      startFrame: frame,
      ...(held && restoreAt({ ...source, config: geometry }, held, from)),
    });
    if (stream.through < to) stream.finish();
    return { ...stream.range(from, to), from, to, publisher: from, header };
  }
  throw new Error("No frame for provisional compile");
}

// The resolved setup identity changes with the wave. A lane reuses projections inside that wave.
const searches = new WeakMap<CompileSetup, ReturnType<typeof rangeCandidates>>();

export async function searchSlice(
  setup: CompileSetup,
  slice: CompileSlice,
  search?: StreamSource["search"],
): Promise<PreparedFrame[]> {
  const indexed = "indexed" in slice;
  const candidates =
    (search === undefined ? searches.get(setup) : undefined) ??
    rangeCandidates({ source: { ...setup.source, search: search ?? fastatomsSearch() }, options: setup.options });
  if (search === undefined) searches.set(setup, candidates);
  const rows: PreparedFrame[] = [];
  const batches = indexed ? readFragment(slice, setup.head, setup.indexedReader!) : residentFrames(slice.frames);
  for await (const batch of batches) rows.push(...candidates(batch));
  return rows;
}

async function* residentFrames<T>(frames: T[], size = INPUT_BATCH_FRAMES): AsyncGenerator<T[]> {
  for (let at = 0; at < frames.length; at += size) yield frames.slice(at, at + size);
}

// Each decode setup belongs to one indexed reader. Its cached decoder can leave with it.
const textDecoders = new WeakMap<IndexedReader["decode"], Awaited<ReturnType<typeof createDecoder>>>();

async function* readFragment(
  { indexed, native }: Extract<CompileSlice, { indexed: IndexedFrames[] }>,
  head: Frame,
  { decode, context }: IndexedReader,
): AsyncGenerator<Frame[]> {
  const decoder = indexed.some((input) => "batches" in input && input.batches.length > 0)
    ? (textDecoders.get(decode) ?? (await createDecoder(decode)))
    : null;
  if (decoder?.backend === "fastatoms") textDecoders.set(decode, decoder);
  let next = 0;
  try {
    for (const input of indexed) {
      const first = "stored" in input ? input.stored[0].index : input.startsAtHead ? 0 : input.batches[0].first;
      while (next < native.length && native[next].index < first) yield [native[next++]];
      const { offsets, frames, cells } = input.images;
      const events = new ImageEvents(offsets, frames, cells);
      if ("stored" in input) {
        yield* residentFrames(await nativeReplay(input), REPLAY_BATCH_FRAMES);
      } else {
        if (input.startsAtHead) yield [head];
        yield* decodeIndexedBatches(input.batches, { decoder: decoder!, context, events, absoluteFlags: true });
      }
    }
    if (next < native.length) yield* residentFrames(native.slice(next));
  } finally {
    if (decoder?.backend === "chemfiles") decoder.close();
  }
}
