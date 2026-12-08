import { type DrawingFractions } from "@/build/trajectory/drawing-frames";
import { type NativeBatch } from "@/core/model/frames";
import {
  type Batch,
  type DecodeResult,
  type Decoder,
  type DecodeSetup,
  type NormalizeContext,
} from "@/read/structure/read-types";

export interface ReadSetup {
  decode: DecodeSetup;
  context: NormalizeContext;
}

export interface ParseStart extends ReadSetup {
  kind: "start";
}

// A plain request leaves the batch for ordered normalization.
export interface ParseRequest {
  kind: "parse";
  batch: number;
  job: Batch;
  plain?: true;
  lean?: boolean;
}

export interface ParsedBatch {
  kind: "parsed";
  batch: number;
  decoded: DecodeResult;
}

export interface NativeReply {
  kind: "native";
  batch: number;
  normalized: NativeBatch;
  drawing: DrawingFractions;
}

// A refusal is a worker error. Frame-level failures travel in the decoded batch.
export interface RefusedBatch {
  kind: "refused";
  batch: number;
  message: string;
}

export type ParseReply = ParsedBatch | NativeReply | RefusedBatch;

export interface ParseExecutor {
  // Zero lanes decodes in the coordinator.
  readonly lanes: number;
  start(setup: ReadSetup, decoder: Pick<Decoder, "decode">): void;
  run(request: ParseRequest): Promise<ParseReply>;
  close(): void;
  drained?(): void;
  produced?(frames: number): void;
}
