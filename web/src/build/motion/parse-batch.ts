// Parse each batch independently so it can be carried into file order.

import { drawingFractions } from "@/build/trajectory/drawing-frames";
import { errorText } from "@/core/errors";
import { normalizeIndependentNative } from "@/read/structure/normalize/normalize";
import { type Decoder, type NormalizeContext } from "@/read/structure/read-types";
import { type ParseReply, type ParseRequest } from "./pool-protocol";

export interface ParseParts {
  readonly decoder: Pick<Decoder, "decode">;
  readonly context: NormalizeContext;
}

export async function parseBatch(request: ParseRequest, parts: ParseParts): Promise<ParseReply> {
  try {
    if (request.plain === true) {
      return {
        kind: "parsed",
        batch: request.batch,
        decoded: await parts.decoder.decode(request.job, request.lean ?? false),
      };
    }
    return await parseNative(request, parts);
  } catch (error) {
    return { kind: "refused", batch: request.batch, message: errorText(error) };
  }
}

async function parseNative(request: ParseRequest, parts: ParseParts): Promise<ParseReply> {
  const lean = await parts.decoder.decode(request.job, true);
  const normalized = normalizeIndependentNative(lean, request.job.first, parts.context);
  if (normalized === undefined) {
    return { kind: "parsed", batch: request.batch, decoded: await parts.decoder.decode(request.job) };
  }
  return { kind: "native", batch: request.batch, normalized, drawing: drawingFractions(normalized.frames) };
}
